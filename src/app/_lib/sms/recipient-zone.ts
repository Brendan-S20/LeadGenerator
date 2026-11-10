import { inQuietHours } from "./time";

/**
 * Issue #12: quiet hours are read in the RECIPIENT's local time, not the
 * business's. The only thing we know about a texter is their number, so the
 * zone comes from its area code (NANP, the three digits after +1).
 *
 * An area code can span more than one zone (the Florida panhandle in 850,
 * north Idaho in 208, western Kansas in 620 and 785, and others below). For
 * those, every zone the code covers is a candidate, and a text that is not a
 * reply is held when it is quiet hours in ANY of them. An area code that is
 * not in the table (a new overlay, Canada, the Caribbean) falls back to the
 * business's own zone plus the four contiguous US zones, so an unknown
 * number can only make the window narrower, never wider: the safe direction
 * for an 8 PM to 8 AM rule.
 *
 * A ported or travelling number keeps its old area code. That is the known
 * limit of any number-based zone, and the reason the fallback errs narrow.
 */

const ET = "America/New_York";
const CT = "America/Chicago";
const MT = "America/Denver";
const AZ = "America/Phoenix";
const PT = "America/Los_Angeles";
const BOISE = "America/Boise";
const DETROIT = "America/Detroit";
const INDY = "America/Indiana/Indianapolis";
const KY = "America/Kentucky/Louisville";
const AK = "America/Anchorage";
const HI = "Pacific/Honolulu";
const PR = "America/Puerto_Rico";

/** The four contiguous US zones. With the business's zone, the fallback for an unknown area code. */
export const CONTIGUOUS_US_ZONES: readonly string[] = [ET, CT, MT, PT];

function codes(list: string, zones: readonly string[], into: Map<string, readonly string[]>): void {
  for (const code of list.split(/\s+/).filter(Boolean)) into.set(code, zones);
}

/** Area code to the zone or zones it covers. US and its territories only. */
export const AREA_CODE_ZONES: ReadonlyMap<string, readonly string[]> = (() => {
  const m = new Map<string, readonly string[]>();
  // Eastern
  codes("203 475 860 959", [ET], m); // CT
  codes("302", [ET], m); // DE
  codes("202 771", [ET], m); // DC
  codes("239 305 321 324 352 386 407 448 561 645 656 689 727 728 754 772 786 813 863 904 941 954", [ET], m); // FL
  codes("229 404 470 478 678 706 762 770 912 943", [ET], m); // GA
  codes("207", [ET], m); // ME
  codes("227 240 301 410 443 667", [ET], m); // MD
  codes("339 351 413 508 617 774 781 857 978", [ET], m); // MA
  codes("231 248 269 313 517 586 616 679 734 810 947 989", [DETROIT], m); // MI
  codes("603", [ET], m); // NH
  codes("201 551 609 640 732 848 856 862 908 973", [ET], m); // NJ
  codes("212 315 329 332 347 363 516 518 585 607 624 631 646 680 716 718 838 845 914 917 929 934", [ET], m); // NY
  codes("252 336 472 704 743 828 910 919 980 984", [ET], m); // NC
  codes("216 220 234 283 326 330 380 419 436 440 513 567 614 740 937", [ET], m); // OH
  codes("215 223 267 272 412 445 484 570 582 610 717 724 814 835 878", [ET], m); // PA
  codes("401", [ET], m); // RI
  codes("803 821 839 843 854 864", [ET], m); // SC
  codes("423 865", [ET], m); // TN east
  codes("802", [ET], m); // VT
  codes("276 434 540 571 686 703 757 804 826 948", [ET], m); // VA
  codes("304 681", [ET], m); // WV
  codes("260 317 463 574 765", [INDY], m); // IN
  codes("502 606 859", [KY], m); // KY east
  // Central
  codes("205 251 256 334 659 938", [CT], m); // AL
  codes("327 479 501 870", [CT], m); // AR
  codes("217 224 309 312 331 447 464 618 630 708 730 773 779 815 847 861 872", [CT], m); // IL
  codes("319 515 563 641 712", [CT], m); // IA
  codes("316 913", [CT], m); // KS east
  codes("270 364", [CT], m); // KY west
  codes("225 318 337 504 985", [CT], m); // LA
  codes("218 320 507 612 651 763 952", [CT], m); // MN
  codes("228 601 662 769", [CT], m); // MS
  codes("314 417 557 573 636 660 816 975", [CT], m); // MO
  codes("402 531", [CT], m); // NE east
  codes("405 539 572 580 918", [CT], m); // OK
  codes("615 629 731 901", [CT], m); // TN middle and west
  codes("210 214 254 281 325 346 361 409 430 469 512 682 713 726 737 806 817 830 832 903 936 940 945 956 972 979", [CT], m); // TX
  codes("262 274 353 414 534 608 715 920", [CT], m); // WI
  // Mountain and Arizona
  codes("303 719 720 970 983", [MT], m); // CO
  codes("406", [MT], m); // MT
  codes("505 575", [MT], m); // NM
  codes("385 435 801", [MT], m); // UT
  codes("307", [MT], m); // WY
  codes("915", [MT], m); // TX El Paso
  codes("480 520 602 623 928", [AZ], m); // AZ, no daylight saving
  // Pacific
  codes(
    "209 213 279 310 323 341 350 369 408 415 424 442 510 530 559 562 619 626 628 650 657 661 669 707 714 747 760 805 818 820 831 840 858 909 916 925 949 951",
    [PT],
    m,
  ); // CA
  codes("702 725 775", [PT], m); // NV
  codes("458 503 971", [PT], m); // OR
  codes("206 253 360 425 509 564", [PT], m); // WA
  // Codes that span two zones: held to both.
  codes("850", [ET, CT], m); // FL panhandle
  codes("219 812 930", [INDY, CT], m); // IN northwest and southwest
  codes("906", [DETROIT, CT], m); // MI upper peninsula
  codes("931", [CT, ET], m); // TN
  codes("620 785", [CT, MT], m); // KS west
  codes("308", [CT, MT], m); // NE west
  codes("701", [CT, MT], m); // ND
  codes("605", [CT, MT], m); // SD
  codes("432", [CT, MT], m); // TX west
  codes("208 986", [BOISE, PT], m); // ID
  codes("541", [PT, BOISE], m); // OR east
  // Alaska, Hawaii, territories
  codes("907", [AK], m);
  codes("808", [HI], m);
  codes("787 939", [PR], m);
  codes("340", ["America/St_Thomas"], m);
  codes("671", ["Pacific/Guam"], m);
  codes("670", ["Pacific/Saipan"], m);
  codes("684", ["Pacific/Pago_Pago"], m);
  return m;
})();

/** The zones a number may be in. Never empty. */
export function recipientZones(e164: string, businessZone: string): readonly string[] {
  const m = /^\+1([2-9][0-9]{2})[2-9][0-9]{6}$/.exec(e164);
  const known = m ? AREA_CODE_ZONES.get(m[1]!) : undefined;
  if (known) return known;
  return [...new Set([businessZone, ...CONTIGUOUS_US_ZONES])];
}

/** True when it is 8 PM to 8 AM in any zone the recipient may be in. */
export function recipientInQuietHours(at: Date, e164: string, businessZone: string): boolean {
  return recipientZones(e164, businessZone).some((zone) => inQuietHours(at, zone));
}
