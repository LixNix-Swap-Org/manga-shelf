/**
 * "Band 14" / "Bd. 14", "014" and "14" are the same regular volume, and so are "1,5" and "1.5" (as POST /volumes stores
 * it); other types keep their label.
 */
function canonicalVolumeNumber(num, type) {
    const s = String(num ?? '').trim();
    if (type !== 'volume') return s;
    const whole = /^(?:(?:band|bd\.?)\s*)?0*(\d+)$/i.exec(s);
    if (whole) return whole[1];
    const decimal = /^0*(\d+)[.,](\d+)$/.exec(s);
    return decimal ? `${decimal[1]}.${decimal[2]}` : s;
}

// Like total_volumes and sort_after: no series has more volumes
const MAX_VOLUME_NUMBER = 5000;

/**
 * Whether a volume number written as a plain number ("-5", "+3", "999999") is no real volume number (0 to
 * MAX_VOLUME_NUMBER, unsigned). Labels ("Artbook", "Schuber 2") are never out of range.
 */
function volumeNumberOutOfRange(value) {
    const numeric = /^([+-]?)(\d+(?:[.,]\d+)?)$/.exec(String(value ?? '').trim());
    return Boolean(numeric && (numeric[1] || Number(numeric[2].replace(',', '.')) > MAX_VOLUME_NUMBER));
}

// SQL fragments on volumes.number_sort (migration 15, kept up to date by triggers): the numeric value of
// volume_number ("Band 12" = 12, "12.5" = 12.5), NULL for labels such as "Schuber 3" or "Starter 1".

/**
 * A regular volume that counts towards progress: type volume, whole number >= 1 ("12.5", volume 0, Schuber,
 * specials and unnumbered entries are extras). Never NULL, so NOT (...) works.
 */
const regularNumberedSql = (v = 'v') =>
    `(${v}.type = 'volume' AND ${v}.number_sort IS NOT NULL AND ${v}.number_sort >= 1 AND instr(${v}.volume_number, '.') = 0)`;

/**
 * A one-volume series (total 1) whose volume has no number: Manga Passion lists "Look Back" as "Special". Without a
 * regular number in the series, an entry of these types is its volume, not an extra.
 */
const SOLE_VOLUME_TYPES = "('volume', 'special')";

/** 1 when the only volume of a one-volume series is owned without a number, else 0; for a query grouped by series. */
const ownedSoleVolumeSql = (m = 'm', v = 'v') =>
    `(COALESCE(${m}.total_volumes, 0) = 1 AND COALESCE(SUM(${regularNumberedSql(v)}), 0) = 0
      AND COUNT(CASE WHEN ${v}.status = 'Vorhanden' AND ${v}.type IN ${SOLE_VOLUME_TYPES} THEN 1 END) > 0)`;

/**
 * Display order of a series' entries: numbered regular volumes and Special Editions by number (a special with
 * sort_after right behind that volume and its Special Edition), then unnumbered Special Editions, Schuber and the
 * other specials. Mirrors getVolumeSortInfo() in frontend/src/utils/volumeHelpers.js.
 */
const volumeOrderSql = (v = 'v') => `
    CASE
        WHEN ${v}.type IN ('volume', 'special_edition') AND ${v}.number_sort IS NOT NULL THEN 1
        WHEN ${v}.type = 'special' AND ${v}.sort_after IS NOT NULL THEN 1
        WHEN ${v}.type = 'special_edition' THEN 1.5
        WHEN ${v}.type = 'special' THEN 3
        ELSE 2
    END ASC,
    COALESCE(CASE WHEN ${v}.type = 'special' THEN ${v}.sort_after END, ${v}.number_sort, 999999) ASC,
    CASE
        WHEN ${v}.type = 'volume' THEN 0
        WHEN ${v}.type = 'special_edition' THEN 1
        ELSE 2
    END ASC,
    ${v}.volume_number ASC`;

module.exports = { MAX_VOLUME_NUMBER, canonicalVolumeNumber, volumeNumberOutOfRange, regularNumberedSql, ownedSoleVolumeSql, SOLE_VOLUME_TYPES, volumeOrderSql };
