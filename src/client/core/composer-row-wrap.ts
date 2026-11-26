// DOM-free decision: does the composer's control row need to wrap?
//
// 输入框底部的按钮行（宿主 .row）里有两个车道（左 tools / 右 trailing）。插件在手机档把
// 这一行钉成 nowrap、并让 trailing 可增长可收缩，于是**多出来的按钮不会折行，只会互相挤压**：
// 压到 min-content 以下，内容就溢出车道、溢出卡片右缘，发送键（唯一的输入确认入口）被画到
// 卡片外面 → 点不到。2026-11-26 的报障就是这个（「不管有多少按钮/胶囊都挤在一行」）。
//
// 修法由 effects/composer-row-wrap.ts 落地：实测到「装不下」才在卡片上打标记，
// layout.css.ts 只认标记开折行。这里只放判定本身，保持零 DOM（core/ 纯度由
// tests/architecture.test.ts 机检），这样「什么算装不下」可以被单测直接钉住。
//
// 判据必须**与折行状态无关**，否则会抖：标记一开、行一折，量到的宽度若跟着变，下一趟就会
// 判「现在装得下了」→ 摘标记 → 又装不下 → 再折。所以判据用「车道内容需要的宽度」而不是
// 「元素现在落在哪里」：需要的宽度由内容决定，shrunk（被压窄）与 wrapped（换行后松开）
// 两种状态下量出来是同一个数。

/** One control lane of the composer row, as measured in the DOM. */
export type LaneDemand = {
  /** The lane's own width right now (padding box, already shrunk by flex). */
  box: number
  /** Width the lane's contents need, independent of the current shrink. */
  needed: number
}

/** The whole control row, as measured in the DOM. */
export type RowDemand = {
  /** Content width of the row: its padding box minus its own horizontal paddings. */
  available: number
  /** Column gap between the row's lanes. */
  gap: number
  lanes: readonly LaneDemand[]
}

/** clientWidth/scrollWidth are integers rounded down, so an exact fit can read 1px
 *  short. One pixel of slack keeps a row that fits from wrapping; anything wider
 *  than that is a real overflow. */
export const WRAP_TOLERANCE_PX = 1

/**
 * Width one lane's children need when laid out side by side.
 * Hidden children (zero width) are ignored, as the host's own
 * `observeControlRow()` does: a lane whose slots render nothing must not
 * contribute a gap.
 * @param childWidths - Required width of each child, in source order.
 * @param gap - The lane's column gap.
 * @returns Sum of the visible widths plus one gap between each adjacent pair.
 */
export function laneNeededWidth(childWidths: readonly number[], gap: number): number {
  const visible = childWidths.filter((width) => width > 0)
  if (visible.length === 0) return 0
  let total = 0
  for (const width of visible) total += width
  return total + Math.max(0, gap) * (visible.length - 1)
}

/**
 * Whether the control row can no longer hold its controls in one line.
 *
 * Two independent ways to be over budget, both are the same user-visible defect:
 * 1. a lane is squeezed below the width its own contents need (flex shrunk it
 *    under `min-width: 0`) — that is how the send key ends up painted outside
 *    the card while the row as a whole still "fits";
 * 2. the lanes no longer fit next to each other.
 * @param row - Measured row demand.
 * @param tolerance - Pixel slack before a fit counts as an overflow.
 * @returns True when the row should wrap onto a second line.
 */
export function rowNeedsWrap(row: RowDemand, tolerance = WRAP_TOLERANCE_PX): boolean {
  const lanes = row.lanes.filter((lane) => lane.box > 0 || lane.needed > 0)
  if (lanes.length === 0) return false
  for (const lane of lanes) {
    if (lane.needed > lane.box + tolerance) return true
  }
  let demand = 0
  for (const lane of lanes) demand += Math.max(lane.box, lane.needed)
  demand += Math.max(0, row.gap) * (lanes.length - 1)
  return demand > row.available + tolerance
}
