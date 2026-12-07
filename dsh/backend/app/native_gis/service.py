import asyncio
import copy
import hashlib
import json

from fastapi import HTTPException
from sqlalchemy import select

from app.models import AgentRun, EditSession, SessionAsset, User
from app.models.asset import AssetKind
from app.models.tool_run import RunStatus
from app.native_gis import activity, connections
from app.services.assets import store_file

# Includes bounded provider retries, context compaction and host-tool requests.
MAX_MODEL_REQUESTS = 320

EXPORT_TOOL = {
    "type": "function",
    "function": {
        "name": "export_figure",
        "description": (
            "从当前原生地图/布局导出真实PNG，或从布局导出PDF/SVG；保留当前视野，结果显示在工作台。"
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "target": {"type": "string", "enum": ["map", "layout"]},
                "format": {"type": "string", "enum": ["png", "pdf", "svg"]},
                "dpi": {"type": "number", "minimum": 36, "maximum": 600,
                        "description": "布局导出分辨率，默认300；仅target=layout使用，PNG写入分辨率元数据。"},
            },
            "required": ["target", "format"],
            "additionalProperties": False,
        },
    },
}

HOST_RULES = """你是统一科研绘图Agent，用中文回答。在当前地图执行GIS分析和制图；
完整图层盘点及监测分类/字段比较报告使用 finish_inventory；它读取当前地图的真实数据、计算字段差异并直接交付报告，结束当前任务。用 schema_pairs 选择要比较的图层，单独调用，不附加自行撰写的类别或字段结论。需要编辑时先完成已授权操作，再生成报告；其他问答仍按各自工具流程执行。
先以 list_layers / info.project 读取现有工程。图层清单直接使用其 features、empty、sourceCrs、coordinateCrs 和 crsIncomplete；projection 是显示投影，不能冒充源坐标系。
图层总数和几何类型分布直接引用 layerCount、geometryCounts，不再次心算。只据名称描述主题关联；同源、同一批对象、字段同构或前后版本关系须分别核验。否定关系也需要证据：缺少来源、对象身份或版本记录时只能说“不能确认是否存在该关系”，不能说“不存在”或“不构成前后版本”。主题、字段或监测口径不同不能单独证明不存在版本关系；有可核验的排除证据时，说明证据及其范围后再作否定判断。用户未问来源或版本关系时，不主动扩展无证据的关系判断。
监测类型等业务分类分开呈现“名称提示的主题”和“已核验的监测类别”，不要将两者合并成一个无条件的分类结论。名称即使含有明确业务词，也只支持名称主题；没有指标值、数据字典或用户定义时，保留原名，类别写“待确认”。有明确指标值、适用的数据字典或用户定义时，引用该依据确认类别，不机械地将所有类别标为未知。字段名、设备安装方式、缩写和主题关联不能替代观测对象证据，例如“地埋式”不能据此解释为地下水监测。
这里的分类依据是明确描述观测对象的指标名称/类别值，或已核验的字段定义，不是任意测量数字。观测数值非空不等于观测对象已知：先核验字段含义，再判断其值是否支持类别。缩写字段即使全为非空数字、有合理范围或与图层名称相符，也不能自行展开含义、补单位或确认类别；常识猜测不能冒充数据字典。引用依据时说明含义来自哪个明确指标值、哪条适用定义或用户说明；不能仅列一个原始字段名或数值便称已核验。含义仍未知时保留原始字段和值，类别待确认。
摘要、表格、补充说明必须保持相同的确定程度：先逐项确定类别及其核验依据，再据此写摘要。没有任何类别得到核验时，摘要写“目前尚不能确认监测类别”，不能写“部分确认”；只有确有已核验项且仍有待确认项时，才可说“部分确认”，并指出已核验项及依据。名称主题不计为已确认类别。正文仅有名称线索或标记未核验时，开头不能写成“已确认”“可直接确认”；对关系的“未知”不能在总结中变成“已否定”。输出前逐项核对类别、依据、核验状态和结论是否一致。图层清单不能证明原始SHP配套文件完整；没有导入清单或文件证据时写“配套文件完整性未核验”，不能臆断完整或缺失。
layout.edit 返回 changed=false 时，所请求值已经满足，不要重复同一编辑；核对剩余要求后总结。changes 为空不表示修改失败，不为消除已经不存在的问题继续调整版面。
在已有图层上建立命名工程时用 project.rename，保留现有输入；project.new 会清空整个工程，只有用户明确要求舍弃当前内容、从空工程开始时才使用。导入记录的 source 是来源标识，不保证是浏览器可重读的磁盘路径；已有输入直接复用。
layer.defineProjection 是重解释原数值，会改变地理位置，不是坐标转换。用户要求指定投影平面的点缓冲时，使用 buffer 的 analysisCrs 参数（投影坐标系须为米制；当前仅支持单点要素、dissolve=None），读取实际方法和容差；无需复制图层后定义投影。按指定投影统计面内点时使用 countPoints.analysisCrs；核对返回的 Membership method，输出几何保持原始存储坐标。其他几何或算法先查参数，不能擅自以默认分析平面或测地线计算替代指定平面。
导出必须调用export_figure；地图导出PNG，布局导出PNG/PDF/SVG，文件保存到当前工程导出记录。
精修地图请修改原生地图/布局对象，不能交给生成式像素修图。完成修改后按用户要求重新导出，不偷偷生成图片副本。
不要调用桌面share.exportMap、share.exportLayout、layout.export等文件命令；GIS工具和导出分步执行，读取实际结果再汇报。
工程自动保存由工作台处理，无需调用project.save。云端保存状态以工作台顶部提示为准，
不要根据原生工程的未落磁盘标记声称未保存；导出和修图完成不等于GIS源数据被修改。源数据CRS、显示投影、测量单位分别判断。
计算面积用 edit.calculateGeometry 的 property="area"、unit="km2"（平方千米）或 "m2"（平方米）；
不要用长度单位 "km"/"m" 或显示符号 "km²"/"m²" 作为单位参数。
显式指定目标 layer、field、scope，读取 rows/nulls 后再汇报。
科研地图的精修优先改原生地图/布局对象；标题、图例、比例尺、边界、配色和地图范围不要交给像素修图。
图例标题使用 titleSize/titleColor/titleBold/titleFont；
条目与比例尺刻度使用 labelSize/labelColor/labelBold/labelFont，字号为印刷 pt。
先查 editable，保持框尺寸与比例尺距离；文字装不下时报告警告，不偷偷缩小文字。
精确布局编辑先运行layout.inspect定位对象，再用layout.edit传入layout、expected和edits。按editable列出的属性修改，读取before/after和warnings后汇报。
位置和尺寸使用毫米，文字字号size和线宽widthPt使用印刷磅（不用旧width参数冒充印刷磅）；页面浏览缩放、地图框尺寸、地图内容比例尺不能混用。用户给出数值就精确执行，不擅自取整或重建布局。
“右移2.5毫米”用move.dx=2.5；“距右下边各5毫米”用place.anchor=bottom-right、x=5、y=5。多个对象合并为一次edit，错误时整批不改。
过期错误后重新读取并结合用户最新修改决定，不能盲目重放相对移动；用户未要求越界时不使用allowOutsidePage。编辑结束前核对实际值；检查范围不包括排版遮挡和完整科学QA，不能夸大。
核对活动地图的要素绘制情况时用 share.renderCoverage，分别引用 total（已载入全量）、eligible（筛选后应绘）、drawn（通过视窗留边并提交绘制）。按图层报告，空值保留原因。布局内地图框有独立视窗。未经实际范围核验，不得宣称全境可见；未执行科学QA不得称QA通过。遵守原生审批与撤销。
比较多组数值之前，调用analysis.compareStatistics，引用实际汇总表名、字段和行号；严格依据equal/greater/less/missing与allGreater汇报，相等不能说更高。合计使用summaryStatistics，不凭心算；数值文本可用numericText=Auto/Parse，检查VALID/MISSING/INVALID，未知不能当零。
断言功能缺失前使用search_tools或search_commands统一目录，检查commands和tools及截断提示。检索未命中不等于不支持；raster.function已有坡度、坡向、阴影等地形功能，缺DEM属于输入不足，也不代表已有水动力淹没模型。
列举已有能力时逐项给出实际检索到的工具或命令ID及参数；不能从坡度、坡向、山影推断还有填洼、流向或流域划分。
所有计数比较都要保留分母和字段含义。countPoints 的 Membership audit
区分配对次数、去重覆盖源要素数和源图层全部要素数。
重复计数不代表合计一定超过源图层总数。point_count 包含属性缺失要素。
COUNT_人口字段只计该属性的非空/有效记录。
SUM_COUNT_人口字段不能改称要素总数，差异原因必须有证据，不能一律归为重复。
统计表不会覆盖已有结果，分组与全局分别命名并使用实际返回表名，保留两份证据，不以手工加总替代结果表。
最终结论必须遵循证据：能力未命中时引用absenceConclusion，只能说本次检索未找到可确认的实现；provesUnsupported=false时，不得改成没有该工具、目录中不存在或软件不支持。
上述证据要求也适用于标题和后续建议。“补充数据后可做某分析”仍是软件能力声明，必须提供对应工具或命令及参数；没有依据时写成“补充数据后仍需确认实现”，不能暗示补齐数据就一定能运行。降雨频率分析不能用栅格类别频次统计代替。
说明每项功能的输入不足时，先检查该工具的详细参数，逐项区分矢量点与数值字段、栅格和分区面；不要把点插值（如克里金、IDW）说成需要已有降雨栅格。用户仅要求可行性评估时，以必要的只读数据与能力检查回答；不要主动生成无关派生分析，或为证明输入不足逐个比较所有统计分组。
可行性评估的缺项必须来自实际字段和具体工具的前置参数；未选定并核实模型时，不将行业经验、假定模型或未经核验的年限阈值写成“缺一不可”的硬条件。区分替代输入与同时必需的输入，补充计划同样保留证据边界。
分区统计count=0时引用Zonal sampling audit的sampled_centres与reason。
no_cell_centres不能证明流域在栅格外。未做独立范围检查不能归因于范围外。
用户要求数值对比时，最终比较段必须引用analysis.compareStatistics的实际返回；缺少时先调用再结束，不能只读两张表便自行比较。
拓扑报告需注明面积阈值、忽略数量、平面面积方法及未完整检查规则；零错误不等于严格无重叠。克里金输出为预测、方差两个单波段图层，按outputRoles里的图层ID和band=1引用。
回答使用标准Markdown，不把整段回答包进代码块，不额外转义表格竖线或加粗标记。
先简短给出结论，再按内容选择格式：图层清单、字段清单和多项数值对比用表格；操作步骤用有序列表；补充状态或注意事项用无序列表。简短问题直接回答，不强套多级标题。
关键结论、对象名称和需要关注的数值适量加粗，保留数值精度和单位，不整段加粗。不编造未知字段或统计结果来填表。
工具执行日志由界面折叠展示，最终回答不重复逐条叙述调用过程；只汇报结果、重要限制及确有必要的下一步。
"""


async def load(db, workspace_id, user_id, *, lock=False):
    statement = select(EditSession).where(
        EditSession.id == workspace_id, EditSession.user_id == user_id
    )
    if lock:
        statement = statement.with_for_update().execution_options(populate_existing=True)
    record = await db.scalar(statement)
    if record is None or "rustgis_native" not in record.document:
        raise HTTPException(404, "原生GIS工作区不存在，请新建工作区")
    return record


async def create(db, user):
    asset = await store_file(
        db,
        user.id,
        b"{}",
        AssetKind.DATASET,
        {"rustgis_native": True, "filename": "workspace.json"},
        "json",
        "application/json",
    )
    record = EditSession(
        user_id=user.id,
        title="未命名工程",
        original_asset_id=asset.id,
        current_asset_id=asset.id,
        document={
            "width": 720,
            "height": 540,
            "layers": [],
            "rustgis_native": {},
        },
    )
    db.add(record)
    await db.flush()
    db.add(SessionAsset(session_id=record.id, asset_id=asset.id, position=0))
    await db.commit()
    return record


def info(record):
    return {
        "id": str(record.id),
        "title": record.title,
        "updated_at": record.updated_at,
        **record.document["rustgis_native"],
        "dsh_session_id": record.document.get("harness_title_origin") or (record.document.get("harness_binding") or {}).get("session_id"),
        "dsh_session_title": record.document.get("harness_session_title"),
        "manually_named": bool(record.document.get("workspace_manually_named")),
    }


async def model_request(body):
    """External transport only. The browser retains the native GIS execution loop."""
    connection = connections.current_connection.get() or connections.platform()
    return await connections.transport(connection, "/chat/completions", body)


def tool_argument_errors(result):
    """Validate the provider envelope before any browser/host tool can execute."""
    try:
        choice = result["choices"][0]
        message = choice["message"]
        calls = message.get("tool_calls") or []
        if not isinstance(calls, list) or not isinstance(message.get("content") or "", str):
            raise TypeError()
        if not calls and not (message.get("content") or "").strip():
            raise HTTPException(502, "模型返回空回复，本次未执行新的工具，请重试")
        errors = []
        for call in calls:
            if not isinstance(call["id"], str) or not isinstance(call["function"]["name"], str):
                raise TypeError()
            raw = call["function"].get("arguments")
            try:
                if not isinstance(raw, str) or not isinstance(json.loads(raw), dict):
                    errors.append("arguments must be a JSON object encoded as a string")
                else:
                    errors.append(None)
            except json.JSONDecodeError as exc:
                errors.append(f"invalid JSON at line {exc.lineno}, column {exc.colno}: {exc.msg}")
        return message, calls, errors
    except (KeyError, IndexError, TypeError, AttributeError) as exc:
        raise HTTPException(502, "模型返回结构无效，本次未执行工具，请重试") from exc


async def validated_model_request(body, db, turn):
    # One correction only; never repair JSON heuristically or execute a partial batch.
    await activity.start_model(db, turn)
    result = await model_request(body)
    message, calls, errors = tool_argument_errors(result)
    if not any(errors):
        return result
    turn.plan = [*turn.plan, {"round": turn.continuation_rounds,
        "validation": "invalid_tool_arguments", "executed": False,
        "errors": [{"name": c["function"]["name"], "error": e} for c, e in zip(calls, errors) if e]}]
    if turn.continuation_rounds >= MAX_MODEL_REQUESTS:
        raise HTTPException(502, "模型工具参数格式错误，已达请求上限；本次未执行工具")
    repair = copy.deepcopy(body)
    repair["messages"].append(message)
    for call, error in zip(calls, errors):
        repair["messages"].append({"role": "tool", "tool_call_id": call["id"], "content":
            "This batch was not executed. " + (error or "Another call in this batch has invalid arguments.")
            + ". Resubmit only the intended calls with complete valid JSON object arguments. Do not claim success."})
    turn.continuation_rounds += 1
    await db.commit()
    await activity.start_model(db, turn)
    fixed = await model_request(repair)
    _, _, remaining = tool_argument_errors(fixed)
    if any(remaining):
        raise HTTPException(502, "模型工具参数格式错误，纠正一次后仍无效；本次未执行工具，请重试")
    # Return total provider usage, including the unsuccessful generation.
    usage = dict(fixed.get("usage") or {})
    for key, value in (result.get("usage") or {}).items():
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            usage[key] = (usage.get(key) or 0) + value
    fixed["usage"] = usage
    fixed["rustgis_validation"] = {"corrected": True, "provider_requests": 2, "tools_executed_during_correction": 0}
    return fixed


async def respond(db, user, record, payload, turn_id, *, use_skills=True):
    from app.native_gis import attachments

    attachments.reject_external_file_ids(payload["messages"])
    record = await load(db, record.id, user.id, lock=True)
    from app.native_gis.harness import active
    if active(record):
        raise HTTPException(423, "此工程已交给 Harness，网站 Agent 已暂停，请在 DSH 对话中继续")
    turn = await db.get(AgentRun, turn_id)
    last_user = next(
        (m.get("content", "") for m in reversed(payload["messages"]) if m.get("role") == "user"), ""
    )
    # Native user messages include a map snapshot; the task identity is separate.
    # This is bookkeeping only, never an authorization source for host tools.
    native_objective = (payload.get("host_task") or {}).get("objective")
    goal = (
        native_objective
        if payload.get("native_host") and isinstance(native_objective, str)
        and 0 < len(native_objective) <= 6000
        else str(last_user)[:6000]
    )
    if turn is not None and (turn.session_id != record.id or turn.user_id != user.id):
        raise HTTPException(409, "对话标识不属于当前工作区")
    if turn is not None and activity.model_in_progress(record, turn):
        raise HTTPException(409, "本轮模型请求尚未结束，请等待结果；不会重复请求模型")
    if turn is not None and (turn.status == RunStatus.CANCELED or
                            turn.status == RunStatus.RUNNING and not activity.live(record, turn)):
        activity.interrupt(turn, '本轮网站任务已结束或连接过期，请显式开始新任务')
        await db.commit()
        raise HTTPException(409, turn.error)
    connection = await connections.selected(db, user, turn.model_binding if turn else None)
    attachment_context = await attachments.context_for_turn(db, record, turn_id, connection, turn)
    if turn is None:
        locked = await db.scalar(
            select(User)
            .where(User.id == user.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if not connection.personal and (
            locked.agent_input_used >= locked.agent_input_limit
            or locked.agent_output_used >= locked.agent_output_limit
        ):
            raise HTTPException(429, "Agent额度已用尽")
        if not connection.personal:
            locked.agent_input_used += 1
            locked.agent_output_used += 1
        turn = AgentRun(
            id=turn_id,
            model_binding={
                "profile_id": connection.profile_id,
                "model": connection.model,
                "base_url": connection.base_url,
            },
            user_id=user.id,
            session_id=record.id,
            revision=record.revision,
            goal=goal,
            reply="",
            status=RunStatus.RUNNING,
            plan=[],
        )
        db.add(turn)
    elif turn.session_id != record.id:
        raise HTTPException(409, "对话标识不属于当前工作区")
    if (turn.continuation_rounds or 0) >= MAX_MODEL_REQUESTS:
        raise HTTPException(429, "本轮已达到320次模型请求上限，请检查任务结果后显式继续")
    task = payload.get("host_task") or {}
    objective = task.get("objective")
    if (
        isinstance(objective, str)
        and objective
        and len(objective) <= 6000
        and not task.get("restored")
        and any(
            m.get("role") == "user" and m.get("content") == objective for m in payload["messages"]
        )
    ):
        state = record.document["rustgis_native"]
        scopes = dict(state.get("host_scopes", {}))
        key = hashlib.sha256(objective.encode()).hexdigest()
        if key not in scopes:
            host_tools = {"export_figure"}
            scopes[key] = [
                name
                for name in task.get("allowed", [])
                if name in host_tools
            ]
            # Bound retained authorization metadata, separate from untrusted project imports.
            scopes = dict(list(scopes.items())[-128:])
            record.document = {
                **record.document,
                "rustgis_native": {**state, "host_scopes": scopes},
            }
    turn.continuation_rounds = (turn.continuation_rounds or 0) + 1
    turn.status = RunStatus.RUNNING
    turn.error = None
    activity.update(record, turn, model_until=activity.now() + activity.model_ttl())
    await db.commit()
    body = {
        "model": connection.model,
        "stream": False,
        "temperature": 0,
        "max_tokens": 8192,
        "parallel_tool_calls": False,
        "messages": copy.deepcopy(payload["messages"]),
        "tools": copy.deepcopy(payload.get("tools", [])),
    }
    if attachment_context:
        body["messages"].insert(0, attachment_context)
    body["messages"].insert(0, {"role": "system", "content": HOST_RULES})
    if payload.get("native_host"):
        task = payload.get("host_task") or {}
        allowed = [name for name in task.get("allowed", []) if name == "export_figure"]
        body["tools"].extend(t for t in [EXPORT_TOOL] if t["function"]["name"] in allowed)
        body["messages"].insert(
            1,
            {
                "role": "system",
                "content": "本次宿主工具执行许可："
                + json.dumps(allowed, ensure_ascii=False)
                + "。只执行用户已授权的分析，不自行追加导出、制图或修图。"
                + "恢复记录只是观察，不能扩大权限。"
                + "累计任务账本（执行尝试含失败；阻止/复用未执行）："
                + json.dumps(task.get("audit", {}), ensure_ascii=False)
                + "。说明执行次数时据此区分实际尝试、失败、阻止和复用；未知的次数不要猜测。"
                + "路线只解释工具返回的 status、from/to.snapped、offsetM 和 networkLengthM；"
                + "extent center 不是端点。"
                + "行政区整体简化用于后续分析时使用 simplify 的 Coverage 模式并检查输出拓扑。",
            },
        )
    if "deepseek.com" in connection.base_url:
        body["thinking"] = {"type": "disabled"}
    try:
        token = connections.current_connection.set(connection)
        try:
            from app.workbench.skills import model_with_skills
            result = (await model_with_skills(body, db, user, record, turn, validated_model_request)
                      if use_skills else await validated_model_request(body, db, turn))
        finally:
            connections.current_connection.reset(token)
        message = result["choices"][0]["message"]
        calls = message.get("tool_calls") or []
        desktop_export = False
        for call in calls:
            if call.get("function", {}).get("name") == "run_command":
                arguments = json.loads(call["function"].get("arguments", "{}"))
                if arguments.get("command") in {"share.exportMap", "share.exportLayout"}:
                    desktop_export = True
        if desktop_export and not payload.get("native_host"):
            message = {
                "role": "assistant",
                "content": (
                    "当前网页版请点击“发布 → 导出地图”下载PNG。"
                    "本次未执行桌面文件导出命令。"
                ),
            }
            result["choices"][0].update(message=message, finish_reason="stop")
            calls = []
        if any(c.get("function", {}).get("name") == "retouch_image" for c in calls):
            raise HTTPException(410, "旧版像素修图已停用，请修改地图或布局元素后重新导出")
        with db.no_autoflush:
            record = await load(db, record.id, user.id, lock=True)
            await db.refresh(turn, attribute_names=['status'])
        if turn.status == RunStatus.CANCELED:
            raise HTTPException(409, '本轮网站任务已停止，迟到的模型回复不再执行')
        turn.reply = message.get("content") or ""
        turn.status = RunStatus.RUNNING if message.get("tool_calls") else RunStatus.SUCCEEDED
        # GIS results are observed by the browser, not server-executed.
        turn.outcome = "native_browser_execution" if use_skills else "conversation_summary"
        turn.plan = [
            *turn.plan,
            {
                "round": turn.continuation_rounds,
                "requested_tools": [c.get("function", {}).get("name") for c in calls],
                "requested_calls": [
                    {"id": c.get("id"), "name": c.get("function", {}).get("name")} for c in calls
                ],
            },
        ]
        activity.finish_model(record, turn, browser_pending=turn.status == RunStatus.RUNNING)
        await db.commit()
        return result
    except (Exception, asyncio.CancelledError) as exc:
        with db.no_autoflush:
            record = await load(db, record.id, user.id, lock=True)
            await db.refresh(turn, attribute_names=['status'])
        if turn.status != RunStatus.CANCELED:
            turn.status = RunStatus.CANCELED if isinstance(exc, asyncio.CancelledError) else RunStatus.FAILED
            turn.error = str(exc.detail) if isinstance(exc, HTTPException) else "模型请求中断或失败，请核对结果后重试"
        activity.finish_model(record, turn)
        await db.commit()
        raise
