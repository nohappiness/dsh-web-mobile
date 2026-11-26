// 2026-11-26 报障：「不管有多少按钮/胶囊都挤在一行，导致输入确认的按钮在手机上都无法点击了」。
//
// 这一组钉的是「什么算装不下」这一步（core/composer-row-wrap.ts 是零 DOM 的纯判定，
// 真正的测量在 effects/composer-row-wrap.ts 里读 host rects）。判定必须满足三件事，
// 少一件就会出现店主能看见的回归：
//   1. 装得下时不折 —— 宿主的折行按各车道 max-content 判定，比实际需要激进；默认 chip 集
//      在 390px 上折出一行 34px 的空白是不可接受的（这条行的高度被店主盯得很紧）。
//   2. 车道被压窄（flex-shrink 压到 min-content 以下）时必须折 —— 这才是「发送键被挤出
//      卡片、点不到」的成因：行看起来「装得下」，是车道被压瘪了。
//   3. 判定与折行状态无关 —— 折行会改变元素落点，如果判据跟着变，标记就会一开一关振荡。
//      下面「同一个需求在压缩态与松开态给出同一个答案」那条就是钉这个的。
import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  WRAP_TOLERANCE_PX,
  laneNeededWidth,
  rowNeedsWrap,
} from '../src/client/core/composer-row-wrap.ts'

test('laneNeededWidth: visible children plus one gap per seam', () => {
  assert.equal(laneNeededWidth([], 3), 0)
  assert.equal(laneNeededWidth([30], 3), 30)
  assert.equal(laneNeededWidth([30, 32], 3), 65)
  assert.equal(laneNeededWidth([30, 32, 18], 8), 96)
})

test('laneNeededWidth: hidden children (zero width) contribute no gap', () => {
  // 相态切换时 activity / 权限槽会渲染成 0 宽：它们不该凭空撑出一条缝。
  assert.equal(laneNeededWidth([0, 30], 3), 30)
  assert.equal(laneNeededWidth([30, 0, 0], 3), 30)
  assert.equal(laneNeededWidth([0, 0], 3), 0)
})

test('rowNeedsWrap: a row that fits keeps a single line', () => {
  // 实测 390px 卡片：内容宽 344，两条车道 200 + 140、缝 3px。
  assert.equal(rowNeedsWrap({ available: 344, gap: 3, lanes: [{ box: 200, needed: 200 }, { box: 140, needed: 140 }] }), false)
})

test('rowNeedsWrap: the 1px rounding slack is not an overflow', () => {
  const at = { available: 344, gap: 3, lanes: [{ box: 200, needed: 200 }, { box: 141, needed: 141 }] }
  assert.equal(rowNeedsWrap(at), false, '203 + 141 + 3 = 344 恰好放下，clientWidth 取整不能把它判成溢出')
  assert.equal(rowNeedsWrap({ ...at, lanes: [{ box: 200, needed: 200 }, { box: 143, needed: 143 }] }), true)
  assert.equal(WRAP_TOLERANCE_PX, 1)
})

test('rowNeedsWrap: a lane squeezed below its content is the defect to wrap for', () => {
  // 这正是现场：两条车道加起来仍「装得下」（因为 trailing 被 flex 压到 60px），
  // 但它自己的内容需要 140px —— 溢出的那 80px 就是跑出卡片右缘的发送键。
  const squeezed = { available: 344, gap: 3, lanes: [{ box: 120, needed: 120 }, { box: 60, needed: 140 }] }
  assert.equal(rowNeedsWrap(squeezed), true)
})

test('rowNeedsWrap: lanes that no longer sit side by side wrap', () => {
  const wide = { available: 300, gap: 3, lanes: [{ box: 200, needed: 200 }, { box: 140, needed: 140 }] }
  assert.equal(rowNeedsWrap(wide), true)
})

test('rowNeedsWrap: no lanes at all (hero phase, replaced composer) never wraps', () => {
  assert.equal(rowNeedsWrap({ available: 344, gap: 3, lanes: [] }), false)
  assert.equal(rowNeedsWrap({ available: 0, gap: 3, lanes: [{ box: 0, needed: 0 }] }), false)
})

test('rowNeedsWrap: the verdict does not depend on the current wrap state', () => {
  // 压缩态（nowrap，trailing 被压到 60）与松开态（wrapped，trailing 拿到 140）必须同判 ——
  // 否则标记一开、行一折，下一趟就判「现在装得下了」→ 摘标记 → 再折，来回抖。
  // 注意这组数字必须自洽：能装得下（needed 之和 + 缝 <= available）的车道根本不会被压窄，
  // 所以「压缩态」必然伴随「需求之和 > 可用宽」——折行后车道各就各位，这个和不变，判定也就
  // 不会翻回 false。这正是标记不抖的原因，拿一组装得下的数字当「松开态」是伪状态。
  const squeezed = rowNeedsWrap({ available: 300, gap: 3, lanes: [{ box: 120, needed: 200 }, { box: 60, needed: 140 }] })
  const relaxed = rowNeedsWrap({ available: 300, gap: 3, lanes: [{ box: 200, needed: 200 }, { box: 140, needed: 140 }] })
  assert.equal(squeezed, true)
  assert.equal(relaxed, true)
})

test('rowNeedsWrap: a wrapping lane does not flip the verdict back to "fits"', () => {
  // 簇内部折成两行后盒子仍被行宽夹住（box 不变、needed 不变），判据必须继续为真。
  const lanes = [{ box: 344, needed: 420 }, { box: 344, needed: 420 }]
  assert.equal(rowNeedsWrap({ available: 344, gap: 3, lanes }), true)
  assert.equal(rowNeedsWrap({ available: 344, gap: 3, lanes: [{ box: 344, needed: 420 }] }), true)
})

test('rowNeedsWrap: no gap when only one lane is visible', () => {
  // tools 在 activity 相态被 hidden：只剩 trailing，缝不该再算一次。
  assert.equal(rowNeedsWrap({ available: 344, gap: 12, lanes: [{ box: 0, needed: 0 }, { box: 320, needed: 320 }] }), false)
  assert.equal(rowNeedsWrap({ available: 344, gap: 12, lanes: [{ box: 0, needed: 0 }, { box: 340, needed: 340 }] }), false)
  assert.equal(rowNeedsWrap({ available: 344, gap: 12, lanes: [{ box: 0, needed: 0 }, { box: 360, needed: 360 }] }), true)
})
