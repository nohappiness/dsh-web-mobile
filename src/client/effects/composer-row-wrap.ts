// Reconciler task: the composer's control row wraps when its controls no longer fit.
//
// 症状（2026-11-26 报障）：「不管有多少按钮/胶囊都挤在一行，导致输入确认的按钮在手机上
// 都无法点击了」。手机上按钮一多，发送键就被挤出卡片右缘，看得见、点不到。
//
// 根因是两条插件规则与宿主契约相反（宿主 0.2.3-alpha.2，dsh-client-ui-conversation 的
// InputBar.module.css）：
//   · 宿主的 .row 本来就是 flex-wrap: wrap，.trailing 是 flex: none + margin-left: auto，
//     注释写明「窄卡片时装不下就把右簇换到下一行，而不是让左边的 chip 缩到重叠」
//     （external:107）；
//   · 插件把 .row 钉成 flex-wrap: nowrap，又把 .trailing 改成 flex: 1 1 auto + min-width: 0
//     （layout.css.ts 的「Composer bottom row on mobile」段），于是车道只能互相挤压；
//     压到 min-content 以下时内容溢出车道，row 是 overflow: visible，发送键就被画到卡片
//     外面去了。
//
// 为什么不直接把 nowrap 改成 wrap（纯 CSS 也能折）：宿主的折行按「各车道 max-content」
// 判定，比实际需要的更激进——默认 chip 集在 390px 上可能提前折出一行 34px 的空白，
// 店主对这条行的高度极敏感（2026-09-23「每个功能键隔的空间太多」、2026-10-20 三轮尺寸
// 调整都在这条行上）。所以改成**实测驱动**：真装不下时才折。判据在
// core/composer-row-wrap.ts（零 DOM、可单测），这里只负责量。
//
// 量什么、怎么不抖：
//   · 「装不下」= 某车道的内容比它现在的盒子宽（被 flex 压窄了），或两条车道并排放不下。
//     两者都用**内容需要的宽度**，与「现在有没有折行」无关 —— 折行不会改变内容需要的
//     宽度，所以标记一开一关不会互相顶成振荡（这是这个效果唯一真正难的地方）。
//   · 结构变化（chip 增删、文本改变）由 reconciler 的树键喂进来，但**先比形状签名**再量：
//     流式期间每批 mutation 都量一次会白读布局（本仓「性能契约」坑位里有先例）。
//     签名相等就整趟不读 DOM。
//   · 纯几何变化（旋屏、软键盘、卡片变宽变窄）由 ResizeObserver 驱动，与签名无关。
//
// 标记落在输入卡上（宿主自己的 [data-composer-card]，全页唯一），CSS 只认标记开折行
// （layout.css.ts「按钮行折行」段）：没有标记时这一行的每一条规则都与 3.3.6 完全一致。
import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
import { installMobileEffect } from '../platform/breakpoints.ts'
import { addReconcilerTask } from './reconciler-adapter.ts'
import { laneNeededWidth, rowNeedsWrap } from '../core/composer-row-wrap.ts'
import type { LaneDemand } from '../core/composer-row-wrap.ts'
import type { ReconcilerTask } from '../core/reconciler-core.ts'

/** Host marker on the composer card: unique on the page, present in every published
 *  host generation (census of all 23 versions, see docs/debug/composer-tree-recon.md §5.6). */
const CARD_SELECTOR = '[data-composer-card]'
const ROW_FRAGMENT = '[class*="_row"]'
const TRAILING_FRAGMENT = '[class*="_trailing"]'
const MARKER_ATTRIBUTE = 'data-mobile-nav'

/** Marker value read by layout.css.ts. */
export const ROW_WRAP_MARKER = 'composer-row-wrap'

const px = (value: string): number => {
  const parsed = Number.parseFloat(value)
  return Number.isFinite(parsed) ? parsed : 0
}

/** The row inside the composer card: the one that owns a trailing lane. */
function rowOf(card: Element): HTMLElement | null {
  for (const row of card.querySelectorAll<HTMLElement>(ROW_FRAGMENT)) {
    if (row.querySelector(':scope > ' + TRAILING_FRAGMENT) !== null) return row
  }
  return null
}

/** Cheap change detector, **no layout read**: shape and text length of every lane
 *  and of each lane's direct children. A chip appearing, disappearing, being
 *  replaced by React or changing its label all move this key; a mutation anywhere
 *  else in the conversation does not. */
function shapeKey(row: Element): string {
  const lanes: string[] = []
  for (const lane of row.children) {
    const children: string[] = []
    for (const child of lane.children) {
      children.push(`${child.childElementCount}:${child.getAttribute('class') ?? ''}:${child.textContent?.length ?? 0}`)
    }
    lanes.push(`${lane.childElementCount}:${lane.getAttribute('class') ?? ''}[${children.join(',')}]`)
  }
  return lanes.join('|')
}

/** Width a lane's child needs. A child that clips its own overflow (ellipsis,
 *  scrollport) reports a larger scrollWidth than it wants to occupy, so it is
 *  measured by its box only — only children with visible overflow are allowed to
 *  claim more room than they currently have. */
function childWidth(child: HTMLElement): number {
  const style = getComputedStyle(child)
  if (style.overflowX !== 'visible') return child.clientWidth
  return Math.max(child.clientWidth, child.scrollWidth)
}

/** One measuring pass: read the row's demand and report whether it must wrap. */
function measureRow(row: HTMLElement): boolean {
  const rowStyle = getComputedStyle(row)
  const gap = px(rowStyle.columnGap)
  const available = row.clientWidth - px(rowStyle.paddingLeft) - px(rowStyle.paddingRight)
  const lanes: LaneDemand[] = []
  for (const lane of row.children) {
    if (!(lane instanceof HTMLElement)) continue
    const widths: number[] = []
    for (const child of lane.children) {
      if (child instanceof HTMLElement) widths.push(childWidth(child))
    }
    const laneGap = px(getComputedStyle(lane).columnGap)
    lanes.push({
      box: lane.clientWidth,
      needed: Math.max(lane.scrollWidth, laneNeededWidth(widths, laneGap)),
    })
  }
  return rowNeedsWrap({ available, gap, lanes })
}

/**
 * Arm the marker on mobile. The task is owned by this effect instance (per apply),
 * so a same-environment reload rebuilds it from scratch; the marker is removed on
 * dispose and on every breakpoint change.
 * @param ctx - Client context, used only to own the effect.
 */
export function installComposerRowWrap(ctx: ClientContext): void {
  installMobileEffect(ctx, 'composer-row-wrap', () => {
    let observedCard: HTMLElement | null = null
    let observedRow: HTMLElement | null = null
    let shape = ''
    let sizing: ResizeObserver | null = null

    const publish = (card: HTMLElement, wrap: boolean): void => {
      const current = card.getAttribute(MARKER_ATTRIBUTE)
      if (wrap) {
        if (current !== ROW_WRAP_MARKER) card.setAttribute(MARKER_ATTRIBUTE, ROW_WRAP_MARKER)
      } else if (current === ROW_WRAP_MARKER) {
        card.removeAttribute(MARKER_ATTRIBUTE)
      }
    }

    const reobserve = (card: HTMLElement, row: HTMLElement): void => {
      observedCard = card
      observedRow = row
      shape = ''
      sizing?.disconnect()
      sizing = null
      if (typeof ResizeObserver === 'undefined') return
      sizing = new ResizeObserver(() => {
        if (observedCard !== null && observedCard.isConnected) publish(observedCard, measureRow(row))
      })
      sizing.observe(card)
      sizing.observe(row)
    }

    const sync = (): void => {
      // 缓存优先：树键在流式期间极密（每个 mutation 批次都会进来），所以这里只做
      // 「还连着吗 / 还在卡里吗」这类零布局的判断，不重复查询。
      const card = observedCard !== null && observedCard.isConnected
        ? observedCard
        : document.querySelector<HTMLElement>(CARD_SELECTOR)
      if (card === null) {
        observedCard = null
        observedRow = null
        shape = ''
        sizing?.disconnect()
        sizing = null
        return
      }
      const row = observedRow !== null && observedRow.isConnected && card.contains(observedRow)
        ? observedRow
        : rowOf(card)
      if (row === null) {
        // The hero/settling phases and a composer replaced by a host chain overlay
        // both read as "no row": drop the marker so a stale one cannot outlive it.
        if (observedRow !== null) {
          publish(card, false)
          observedRow = null
          shape = ''
          sizing?.disconnect()
          sizing = null
        }
        observedCard = card
        return
      }
      if (observedRow !== row) reobserve(card, row)
      const next = shapeKey(row)
      if (next === shape) return
      shape = next
      publish(card, measureRow(row))
    }

    const task: ReconcilerTask = {
      name: 'composer-row-wrap',
      scopes: ['*'],
      ensure: () => {
        sync()
      },
      dispose: () => {
        sizing?.disconnect()
        sizing = null
        if (observedCard !== null && observedCard.isConnected) publish(observedCard, false)
        observedCard = null
        observedRow = null
        shape = ''
      },
    }

    const removeTask = addReconcilerTask(task)
    return () => {
      removeTask()
    }
  })
}
