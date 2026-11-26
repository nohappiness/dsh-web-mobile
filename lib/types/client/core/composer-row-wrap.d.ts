/** One control lane of the composer row, as measured in the DOM. */
export type LaneDemand = {
    /** The lane's own width right now (padding box, already shrunk by flex). */
    box: number;
    /** Width the lane's contents need, independent of the current shrink. */
    needed: number;
};
/** The whole control row, as measured in the DOM. */
export type RowDemand = {
    /** Content width of the row: its padding box minus its own horizontal paddings. */
    available: number;
    /** Column gap between the row's lanes. */
    gap: number;
    lanes: readonly LaneDemand[];
};
/** clientWidth/scrollWidth are integers rounded down, so an exact fit can read 1px
 *  short. One pixel of slack keeps a row that fits from wrapping; anything wider
 *  than that is a real overflow. */
export declare const WRAP_TOLERANCE_PX = 1;
/**
 * Width one lane's children need when laid out side by side.
 * Hidden children (zero width) are ignored, as the host's own
 * `observeControlRow()` does: a lane whose slots render nothing must not
 * contribute a gap.
 * @param childWidths - Required width of each child, in source order.
 * @param gap - The lane's column gap.
 * @returns Sum of the visible widths plus one gap between each adjacent pair.
 */
export declare function laneNeededWidth(childWidths: readonly number[], gap: number): number;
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
export declare function rowNeedsWrap(row: RowDemand, tolerance?: number): boolean;
//# sourceMappingURL=composer-row-wrap.d.ts.map