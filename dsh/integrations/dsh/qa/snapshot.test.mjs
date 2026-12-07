import test from 'node:test'
import assert from 'node:assert/strict'
import { gunzipSync } from 'node:zlib'
import { harnessSnapshot } from '../../../frontend/src/api/harnessSnapshot.ts'

test('large unicode snapshots cross the former raw 32 MiB limit losslessly', async () => {
  const text = JSON.stringify({ name: '示例坡度（度）', raster: 'x'.repeat(33 * 1024 * 1024) })
  const payload = await harnessSnapshot(text)
  assert.equal(payload.text, undefined)
  assert.equal(gunzipSync(Buffer.from(payload.text_gzip_base64, 'base64')).toString(), text)
  assert.ok(Buffer.byteLength(JSON.stringify(payload)) < 48 * 1024 * 1024)
  assert.deepEqual(await harnessSnapshot('{"name":"小工程"}'), { text: '{"name":"小工程"}' })
})
