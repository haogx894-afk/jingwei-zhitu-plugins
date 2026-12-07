import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, readFile, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileRequest, readShapefile, MAX_IMPORT_BYTES } from '../plugin/fileImport.js'
const signal=()=>new AbortController().signal
async function fixture(t) {
 const root=await mkdtemp(join(tmpdir(),'jwzt-file-import-'));t.after(()=>rm(root,{recursive:true,force:true}))
 // Resolve macOS /var -> /private/var: the product deliberately rejects symlinks.
 const {realpath}=await import('node:fs/promises');const dir=await realpath(root)
 for(const ext of ['shp','shx','dbf','prj','cpg'])await writeFile(join(dir,'区域.'+ext),Buffer.from('fixture-'+ext))
 return {dir,params:{path:join(dir,'区域.shp'),name:'区域'}}
}
test('exact five parts read once with hashes, originals unchanged',async t=>{
 const {params}=await fixture(t);const result=await readShapefile(params,signal())
 assert.equal(result.files.length,5);assert.equal(result.manifest.length,5)
 for(const f of result.files)assert.deepEqual(Buffer.from(f.data_base64,'base64'),await readFile(f.path))
})
test('request planning is pure and excludes additional paths, scripts, directories and streaming',()=>{
 assert.equal(fileRequest({path:'/nonexistent/a.shp'}).files.length,5)
 for(const p of [{path:'https://x/a.shp'},{path:'relative.shp'},{path:'/x/../a.shp'},{path:'/x/a.csv'},{path:'/x/a.shp',url:'https://x'},{path:'/x/a.shp',stream:true}])assert.throws(()=>fileRequest(p))
})
test('missing required sidecar or absent CRS rejects instead of guessing',async t=>{
 const {params,dir}=await fixture(t);await rm(join(dir,'区域.shx'))
 await assert.rejects(readShapefile(params,signal()),/缺少必需/)
 await writeFile(join(dir,'区域.shx'),'shx');await rm(join(dir,'区域.prj'))
 await assert.rejects(readShapefile(params,signal()),/缺少 .prj/)
 assert.equal((await readShapefile({...params,crs:'EPSG:4326'},signal())).files.length,4)
})
test('symlink to another file and excessive size remain rejected after approval',async t=>{
 const {params,dir}=await fixture(t);await rm(params.path);await symlink(join(dir,'区域.dbf'),params.path)
 await assert.rejects(readShapefile(params,signal()),/符号链接/)
 await rm(params.path);await writeFile(params.path,Buffer.alloc(MAX_IMPORT_BYTES+1))
 await assert.rejects(readShapefile(params,signal()),/20 MiB/)
})
test('canceled transfer rejects before opening even nonexistent files',async()=>{
 const c=new AbortController();c.abort()
 await assert.rejects(readShapefile({path:'/not-present/fixture.shp'},c.signal),/取消/)
})
