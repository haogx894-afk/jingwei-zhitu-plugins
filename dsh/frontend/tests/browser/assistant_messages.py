"""Presentation regression: mount the real assistant with a deterministic host-state fixture.
Run: uv run --project backend --with playwright python frontend/tests/browser/assistant_messages.py
Requires Vite on 7301; synthetic six-layer reply, no account/model/GIS data is touched.
"""
import json
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.data/assistant-format'
ANSWER = '''当前地图共有 **6 个图层**（按图层列表自上而下）：

| # | 图层名 | 几何类型 | 要素数 |
|---|---|---|---|
| 1 | 样例交汇点 | 点 | 50 |
| 2 | 样例监测站A | 点 | 140 |
| 3 | 样例监测站B | 点 | 29 |
| 4 | 样例水位计 | 点 | 46 |
| 5 | 样例行政区_单部件融合为多部件 | 面 | 3700 |
| 6 | 样例安置点 | 点 | 170 |

- 当前选中图层：**样例交汇点**
- 底图：ocean；投影：Mercator；中心约 116°E, 40°N，比例尺 1:360,000

### 接下来
1. 查看字段
2. 做统计或制图

字段示例：`area_km2`。

```json
{"unit": "km²", "value": 38.875}
```

[文档](https://example.com/docs)
<script>window.__unsafe = true</script>
[危险链接](javascript:alert(1))
![不自动加载远程图片](https://example.com/private.png)
'''
ENTRIES = [
    {'type':'user','text':'当前有什么图层？'},
    {'type':'assistant','text':'我先读取当前地图的图层列表。'},
    {'type':'tool','name':'run_command','summary':'project.info {}','result':'{"maps":1}','error':False},
    {'type':'assistant','text':'继续核对各图层的要素数量。'},
    {'type':'tool','name':'run_command','summary':'layer.list {}','result':'{"count":6}','error':False},
    {'type':'tool','name':'run_command','summary':'map.info {}','result':'{"projection":"Mercator"}','error':False},
    {'type':'assistant','text':ANSWER},
]
STATE = dict(open=True,focus=False,busy=False,compacting=False,paused=False,generation=1,serial=1,pending=None,preview=None,draft='',scope='当前地图：Map',font=16,
             history=[],model='fixture',models=['fixture'],conversation={'entries':ENTRIES},task={'rounds':3,'calls':3,'round_limit':64,'call_limit':256},undo_entry=None,undo_available=False,undo_blocked=None,undone=None)
HTML = '''<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0"><div id="root" style="position:relative;width:100vw;height:100vh;background:#edf0f5"></div><script type="module">
import RefreshRuntime from '/@react-refresh';RefreshRuntime.injectIntoGlobalHook(window);window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;
const {default:React}=await import('/node_modules/.vite/deps/react.js');const {default:ReactDOM}=await import('/node_modules/.vite/deps/react-dom_client.js');const {createRoot}=ReactDOM;
await import('/src/index.css');const {default:Assistant}=await import('/src/components/native-assistant/NativeAssistant.tsx');
window.fixture=FIXTURE;
const host={assistantSnapshot:async()=>structuredClone(window.fixture),assistantAction:async p=>structuredClone(window.fixture),assistantPane:async p=>{window.fixture.open=!p.close;return {};}};
createRoot(document.getElementById('root')).render(React.createElement(Assistant,{host,ready:true,onAttach:()=>{}}));
</script></body></html>'''.replace('FIXTURE',json.dumps(STATE,ensure_ascii=False).replace('<','\\u003c'))

def main():
    OUT.mkdir(parents=True,exist_ok=True)
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel='chrome',headless=True)
        page=browser.new_page(viewport={'width':1000,'height':1000})
        errors=[];remote_images=[]
        page.on('pageerror',lambda e:(errors.append(str(e)),print('BROWSER ERROR:',str(e),flush=True)))
        page.on('request',lambda r:remote_images.append(r.url) if r.url.endswith('private.png') else None)
        page.route('**/__qa_assistant_messages__',lambda r:r.fulfill(content_type='text/html',body=HTML))
        page.goto('http://127.0.0.1:7301/__qa_assistant_messages__')
        ai=page.locator('.gis-assistant');ai.locator('.reply').first.wait_for()
        page.wait_for_timeout(800)
        ai.locator('.messages').evaluate('(e)=>{e.scrollTop=0;e.dispatchEvent(new Event("scroll"))}')
        page.screenshot(path=str(OUT/'reply.png'))
        tables=ai.locator('.reply table').count()
        process=ai.locator('.execution-process').count()
        print(json.dumps({'answer_tables':tables,'process_groups':process,'legacy_details':ai.get_by_text('查看执行与核验详情',exact=True).count(),'errors':errors},ensure_ascii=False),flush=True)
        assert tables==1,'Markdown table must render as a table, not pipe-delimited text'
        assert ai.locator('.reply tbody tr').count()==6
        assert ai.locator('.reply strong').filter(has_text='6 个图层').count()==1
        assert ai.locator('.reply ul > li').count()==2
        assert ai.locator('.reply ol > li').count()==2
        assert ai.locator('.reply h3').inner_text()=='接下来'
        assert '38.875' in ai.locator('.reply pre code').inner_text()
        assert process==1 and not ai.locator('.execution-process').evaluate('(e)=>e.open')
        assert ai.get_by_text('查看执行与核验详情',exact=True).count()==0
        assert not ai.get_by_text('我先读取当前地图的图层列表。',exact=True).is_visible()
        assert ai.get_by_role('link',name='文档').get_attribute('rel')=='noreferrer noopener'
        details=ai.locator('.execution-process');details.locator(':scope > summary').click()
        assert ai.get_by_text('我先读取当前地图的图层列表。',exact=True).is_visible()
        assert details.locator('.execution-step').count()==5
        page.screenshot(path=str(OUT/'process-expanded.png'))
        # Polling/stream updates must not reset a user's expanded process panel.
        page.evaluate("fixture.busy=true;fixture.conversation.entries.pop();fixture.preview='当前共有 **6 个图层**。\\n\\n- 正在核对结果'")
        page.wait_for_timeout(1000)
        assert details.evaluate('(e)=>e.open')
        assert ai.locator('.streaming-reply strong').inner_text()=='6 个图层'
        page.evaluate("fixture.conversation.entries.push({type:'tool',name:'run_command',summary:'layer.fields {}',result:'{}',error:false})")
        page.wait_for_timeout(400)
        assert ai.locator('.execution-process').count()==1 and details.evaluate('(e)=>e.open')
        assert not page.evaluate('window.__unsafe || false') and not remote_images
        assert not ai.locator('a[href^="javascript:"]').count()
        page.evaluate('(s)=>{window.fixture=s}',STATE)
        page.set_viewport_size({'width':420,'height':900});page.wait_for_timeout(800)
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        assert ai.locator('.ai').evaluate('(e)=>e.scrollWidth<=e.clientWidth+1')
        page.screenshot(path=str(OUT/'reply-narrow.png'))
        page.evaluate("fixture.conversation.entries.push({type:'user',text:'继续检查'}, {type:'tool',name:'run_command',summary:'layer.list {}',result:'{}',error:true}, {type:'assistant',text:'**本步失败**，请检查数据。'})")
        page.wait_for_timeout(900)
        assert ai.locator('.execution-process').count()==2
        assert ai.locator('[role=alert]').filter(has_text='本步执行失败').is_visible()
        assert not errors,errors
        (OUT/'result.json').write_text(json.dumps({'status':'pass','checks':['six-row table','bold lists heading code','one collapsed process per turn','intermediate updates grouped','expanded state survives polling','streaming markdown','no active HTML or remote image loads','narrow layout'],'errors':errors},ensure_ascii=False,indent=2))
        browser.close()

if __name__=='__main__':main()
