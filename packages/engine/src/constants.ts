/**
 * Every tunable used by the likelihood model. Each carries its source or
 * "ASSUMPTION" (tune in playtesting / calibration; never treat as researched).
 * Coordinates: feet, origin centre ice, attacking team always shoots at +x.
 * Immutable module state: safe in Web Workers and on the server.
 */

/** Net centre. Source: hockeyR shot-distance code uses x = +/-89. */
export const NET = { x: 89, y: 0 } as const;

/** Distance bucket edges (ft); must match pipeline/config.py DISTANCE_BUCKETS_FT. */
export const DISTANCE_BUCKETS_FT = [0, 10, 20, 30, 45, 64, 200] as const;

/**
 * Named offensive-zone spots for "skate to" options (feet).
 * Blue line x=25 (config BLUE_LINE_X_FT); end-zone faceoff dots ~20 ft out from the
 * goal line (x~69) and ~22 ft off centre, circles radius 15 ft. ASSUMPTION from standard
 * NHL rink dimensions; verify against the official rulebook rink diagram before release.
 * y > 0 is the attacking team's left as it faces the net (ASSUMPTION; matches normalised API sign).
 */
export const OZ_SPOTS = {
  point_left: { x: 33, y: 22 },
  point_middle: { x: 33, y: 0 },
  point_right: { x: 33, y: -22 },
  half_wall_left: { x: 58, y: 36 },
  half_wall_right: { x: 58, y: -36 },
  circle_top_left: { x: 54, y: 22 },
  circle_top_right: { x: 54, y: -22 },
  hash_left: { x: 69, y: 30 },
  hash_right: { x: 69, y: -30 },
  bumper_slot: { x: 60, y: 0 },
  slot: { x: 75, y: 0 },
  net_front: { x: 84, y: 0 },
  goal_line_left: { x: 89, y: 15 },
  goal_line_right: { x: 89, y: -15 },
  behind_net: { x: 96, y: 0 },
} as const;
export type SpotName = keyof typeof OZ_SPOTS;

/** Pass completion: logit = B0 + DIST*d + LANE*laneThreat + PRESSURE*receiverThreat + SKILL*ln(playmakingMult). ASSUMPTION (fit on Big Data Cup). */
export const PASS = {
  B0: 4,
  DIST_PER_FT: -0.035,
  LANE: -2.8,
  PRESSURE: -1.1,
  SKILL: 1.0,
  LANE_SIGMA_FT: 4.0,     // width of a defender's stick-reach "shadow"
  PRESSURE_SIGMA_FT: 6.0,
  CAP: 0.98,
  FLOOR: 0.02,
} as const;

/** Skating / carry: P(keeps the puck). ASSUMPTION. */
export const SKATE = {
  B0: 2.7,
  DIST_PER_FT: -0.03,
  THREAT: -2.0,
  SKILL: 1.0,
  SIGMA_FT: 5.0,
  CAP: 0.98,
  FLOOR: 0.05,
} as const;

/**
 * Rimming it: the puck goes round the end boards, behind the net, to a man on the other side. Sticks in the middle
 * cannot touch it, but it is slow and the far man has to win it off the wall. ASSUMPTION — tune.
 */
export const RIM = {
  B0: 1.75,
  ARC_PER_FT: -0.005,
  /** Per foot the receiver has to come over to the boards. */
  REACH_PER_FT: -0.035,
  PRESSURE: -0.9,
  SKILL: 0.4,
  PRESSURE_SIGMA_FT: 7,
  /** Farthest from the boards he can be to send one, or to get to one. */
  FROM_FT: 13,
  TO_FT: 21,
  CAP: 0.92,
  FLOOR: 0.1,
} as const;

/**
 * Drawn play: every skater with a line moves along it at the same time. All ASSUMPTION — tune. The play lasts until the
 * man with the puck is there (SKATE_SPEED_FPS); the others get as far as their legs take them.
 */
export const MOVE = {
  FREE_SPEED_FPS: 16,     // without the puck
  CARRY_MAX_FT: 45,       // longest line for the puck carrier
  FREE_MAX_FT: 64,        // longest line for anybody else
  MIN_FT: 3,              // shorter is a wobble of the thumb, not a line
  MAX_POINTS: 10,         // corners in one line
  STEPS_PER_S: 4,         // how often the kill is moved while he skates
  REACT_S: 1,             // until the kill is chasing the new play and no longer standing in the old one
  TRAIL_FT: 10,           // the box and the goalie are this far of skating behind him when he arrives
  SNAP_FT: 2.5,           // a line ending this close to a named spot ends on it
  SWITCH_FT: 8,           // skate into a teammate who has no line of his own and he takes the ice you left
  STEPS_MAX: 4,           // steps in one drawn play: each but the last ends in a pass
  HOLD_B0: 3.2,           // logit of keeping it while standing still and the others move
} as const;

/** The kill picks up men who are off their usual spots (its shape already accounts for those). ASSUMPTION — tune. */
export const COVER = { K: 0.6, MAX_FT: 12, GOAL_SIDE_FT: 4, RANGE_FT: 48 } as const;

/**
 * A back door: a man without the puck runs in behind the kill at the far post and gets it there in the same play. The
 * sticks between him and the puck only matter as far as their owners still know where he is, so it opens with every move
 * in a row the kill has been chasing: against a set kill it is just a pass through traffic. ASSUMPTION — tune.
 */
export const BACK_DOOR = {
  OPEN: [0, 0.3, 0.6, 0.8], // share of the sticks and bodies that have lost him, by moves in a row (0 to TEMPO.BUILD_MAX)
  PUCK_FT: 8,               // the puck is at least this far off the middle, or neither post is the far one
  RUN_FT: 12,               // a man already standing there is no surprise
  DEPTH_FT: 12, NEAR_Y: 2, FAR_Y: 14, // the ice beside the far post
} as const;

/**
 * A give-and-go: the man with the puck gives it away, cuts and gets it straight back. Whoever was on him goes with him,
 * unless the kill has been chasing for a while or that defender has the puck to go to. ASSUMPTION — tune.
 */
export const GIVE_AND_GO = {
  FOLLOW: [1, 0.6, 0.3, 0], // how much of the way he is followed, by moves in a row before it (0 to TEMPO.BUILD_MAX)
  RETURN_S: 2,              // the pass back is one touch
} as const;

/** Shot block risk per defender in the shooting lane. ASSUMPTION. */
export const BLOCK = { PER_DEFENDER: 0.45, SIGMA_FT: 2.5 } as const;

/** Net-zone multipliers on P(goal | unblocked shot). ASSUMPTION, seeded so high glove > high blocker
 * (cited goal shares 23.6% vs 18.3%, see data/model_priors.json). Mean over zones = 1. */
export const ZONE_FACTOR = {
  high_glove: 1.3,
  high_blocker: 1.1,
  low_glove: 0.85,
  low_blocker: 0.9,
  five_hole: 0.85,
} as const;
export type NetZone = keyof typeof ZONE_FACTOR;

/** Relative on-net accuracy by zone (corners are harder to hit). ASSUMPTION; display only. */
export const ZONE_ACCURACY = {
  high_glove: 0.8,
  high_blocker: 0.8,
  low_glove: 0.95,
  low_blocker: 0.95,
  five_hole: 1.05,
} as const;

/** Game shot options -> play-by-play shotType keys used for base rates.
 * 'one-timer' is not a PBP shot type; it borrows slap/snap rates with a release bonus. ASSUMPTION.
 * `keepsLate`: share of the goalie's lateness still there when the puck leaves the stick (a one-timer
 * keeps all of it, a wind-up lets him get set). ASSUMPTION — tune. */
export const SHOT_OPTIONS = {
  wrist: { dataKeys: ["wrist"], releaseMult: 1.0, keepsLate: 0.5 },
  snap: { dataKeys: ["snap"], releaseMult: 1.0, keepsLate: 0.6 },
  slap: { dataKeys: ["slap"], releaseMult: 1.0, keepsLate: 0.35 },
  backhand: { dataKeys: ["backhand"], releaseMult: 1.0, keepsLate: 0.45 },
  one_timer: { dataKeys: ["slap", "snap"], releaseMult: 1.0, keepsLate: 1 },
  tip: { dataKeys: ["tip-in", "deflected"], releaseMult: 1.0, keepsLate: 0.9 },
  wrap_around: { dataKeys: ["wrap-around"], releaseMult: 1.0, keepsLate: 0.3 },
} as const;
export type ShotOption = keyof typeof SHOT_OPTIONS;

/** ASSUMPTION — tune: what the best look there is comes to. Chances bend toward it, so a great look is worth about half and never more. */
export const GOAL_CAP = 0.5;
export const LAST_MID_FT = 11;         // the open-ended last distance bucket (64 ft and out) counts as centred this far past its edge: the zone ends at 76
export const MIN_BASE_SAMPLE = 50;     // pool across types below this (matches pipeline min_cell)

// ---------------------------------------------------------------------------------------------
// Game rules used by the run simulation (clock.ts, sim.ts). These are rules, not stats.

/** Regulation period length (s). Source: NHL rulebook; matches pipeline/config.py PERIOD_LENGTH_S. */
export const PERIOD_LENGTH_S = 1200;
/** Regular-season overtime: 5 minutes of 3-on-3, then a shootout. Source: NHL rulebook (since 2015-16). */
export const REG_OT_LENGTH_S = 300;
/** Playoff overtime periods are full 20-minute 5-on-5 periods. Source: NHL rulebook. */
export const PLAYOFF_OT_LENGTH_S = 1200;
/** Regulation periods before overtime. Source: NHL rulebook. */
export const REGULATION_PERIODS = 3;
/** Penalty lengths (s). Source: NHL rulebook; MINOR matches pipeline/config.py MINOR_S. */
export const PENALTY_S = { minor: 120, double_minor: 240, major: 300 } as const;
/** A team never drops below 3 skaters; extra penalties queue. Source: NHL rulebook. */
export const MIN_SKATERS = 3;
export const BASE_SKATERS = 5;          // regulation and playoff OT, per side (NHL rulebook)
export const REG_OT_BASE_SKATERS = 3;   // regular-season 3-on-3 OT (NHL rulebook)
export const MAX_ACTIVE_PENALTIES_PER_SIDE = BASE_SKATERS - MIN_SKATERS;

/** Named set plays: a pass to a spot, then a shot from there. Odds = pass p x shot pGoal.
 * Spots, shot types and aim points are ASSUMPTION — tune in playtesting. The cross-seam play goes to the
 * circle AWAY from the carrier: `toSpot`/`corner` are written for a carrier on the left and mirror for a
 * carrier on the right. Always read the spot through tempo.setPlayTarget, not from this table.
 * `feedLogit`: added to the logit of the pass (a one-timer feed has to be in the wheelhouse; the net-front
 * play is a low shot-pass that only has to reach a stick). The low feed needs a carrier behind the goal line.
 * ASSUMPTION — tune. */
export const SET_PLAYS = {
  point_one_timer: { label: "Point one-timer", toSpot: "point_middle", option: "one_timer", corner: "bottom_right", feedLogit: 0.8 },
  cross_seam_one_timer: { label: "Cross-seam one-timer", toSpot: "circle_top_right", option: "one_timer", corner: "top_right", feedLogit: 0.3 },
  bumper_one_timer: { label: "Bumper one-timer", toSpot: "bumper_slot", option: "one_timer", corner: "top_right", feedLogit: 0 },
  net_front_tip: { label: "Net-front tip", toSpot: "net_front", option: "tip", corner: "bottom_left", feedLogit: 0.9 },
  low_feed: { label: "Behind-the-net feed", toSpot: "slot", option: "one_timer", corner: "top_right", feedLogit: 0.8 },
} as const satisfies Record<string, { label: string; toSpot: SpotName; option: ShotOption;
  corner: "top_left" | "top_right" | "bottom_left" | "bottom_right" | "five_hole"; feedLogit: number }>;
export type SetPlayId = keyof typeof SET_PLAYS;

// ---------------------------------------------------------------------------------------------
// Discrete-event power-play simulation tunables (formation.ts, sim.ts). All ASSUMPTION — tune in
// playtesting; none of these are historical facts and none may be shown as such in UI copy.

/** PP skater counts the formation tables cover: 4 (reg-season OT 4v3), 5 (normal), 6 (goalie pulled). */
export type PpSkaterCount = 4 | 5 | 6;
type Spots4 = readonly [SpotName, SpotName, SpotName, SpotName];
type Spots5 = readonly [SpotName, SpotName, SpotName, SpotName, SpotName];
type Spots6 = readonly [SpotName, SpotName, SpotName, SpotName, SpotName, SpotName];

/**
 * PP formations as ordered spot lists per skater count; the first spot is the puck carrier's default.
 * ASSUMPTION — tune. umbrella: QB at the top, flanks on the half walls, bumper + net front.
 * one_three_one: QB on the right half wall, one point, bumper, left flank at the circle top, net front.
 * overload: written for the LEFT strong side; formation.ts mirrors every "_left"/"_right" spot name when
 *   the strong side is right. Carrier on the strong half wall, one low on the goal line, bumper and net
 *   front stacked on that side, the weak side thinly covered (middle point; 6th skater at the weak circle top).
 * spread: two points, two flanks low at the hashmarks, net front (4 skaters: one flank only; 6th skater in the bumper).
 */
export const PP_FORMATIONS = {
  umbrella: {
    4: ["point_middle", "half_wall_left", "half_wall_right", "net_front"],
    5: ["point_middle", "half_wall_left", "half_wall_right", "bumper_slot", "net_front"],
    6: ["point_middle", "half_wall_left", "half_wall_right", "bumper_slot", "net_front", "goal_line_left"],
  },
  one_three_one: {
    4: ["half_wall_right", "point_middle", "circle_top_left", "net_front"],
    5: ["half_wall_right", "point_middle", "bumper_slot", "circle_top_left", "net_front"],
    6: ["half_wall_right", "point_middle", "bumper_slot", "circle_top_left", "net_front", "goal_line_left"],
  },
  overload: {
    4: ["half_wall_left", "goal_line_left", "net_front", "point_middle"],
    5: ["half_wall_left", "goal_line_left", "bumper_slot", "net_front", "point_middle"],
    6: ["half_wall_left", "goal_line_left", "bumper_slot", "net_front", "point_middle", "circle_top_right"],
  },
  spread: {
    4: ["point_left", "point_right", "hash_left", "net_front"],
    5: ["point_left", "point_right", "hash_left", "hash_right", "net_front"],
    6: ["point_left", "point_right", "hash_left", "hash_right", "net_front", "bumper_slot"],
  },
} as const satisfies Record<string, { 4: Spots4; 5: Spots5; 6: Spots6 }>;

/**
 * Who does which job on the power play, from the only things the export knows: listed position, the
 * playmaking / finishing ratings and how close to the net he shoots from. All ASSUMPTION — tune: a defenceman runs the point, the best passers work the
 * flanks, centres and finishers take the bumper, a big body (the least-used passer) stands in front.
 */
export const ROLE_FIT = {
  D: { point: 3, flank: 0.4, bumper: -1, net: -2 },
  F: { point: 0, flank: 1, bumper: 0.9, net: 1 },
  PLAYMAKING: { point: 1, flank: 1.6, bumper: 0.2, net: -1 }, // x ln(playmaking multiplier)
  FINISHING: { point: 0, flank: 0.8, bumper: 0.8, net: 0.4 }, // x ln(finishing multiplier)
  CENTRE_BUMPER: 0.15,
  /**
   * x ln(his chance quality per attempt / league), shrunk by attempts: men who live at the net take high-quality
   * shots, flank shooters take long ones. This is what puts a big shooter in the circle and not in the crease.
   */
  CLOSE_SHOTS: { point: -0.8, flank: -1.5, bumper: 0.7, net: 1.5 },
  CLOSE_SHOTS_PRIOR_ATTEMPTS: 15,
} as const;

/**
 * PK shapes as offsets (ft) from PK.ANCHOR, before the puck-side shift. ASSUMPTION — tune.
 * box: 4 PK (two high, two low); diamond: 4 PK alternative; triangle: 3 PK;
 * five: 5 PK (only vs a 6-skater PP) = box plus one defender on the anchor (the slot).
 */
export const PK_TEMPLATES = {
  box: [{ x: -14, y: 12 }, { x: -14, y: -12 }, { x: 8, y: 7 }, { x: 8, y: -7 }],
  diamond: [{ x: -18, y: 0 }, { x: -4, y: 16 }, { x: -4, y: -16 }, { x: 10, y: 0 }],
  triangle: [{ x: -14, y: 12 }, { x: -14, y: -12 }, { x: 8, y: 0 }],
  five: [{ x: -14, y: 14 }, { x: -14, y: -14 }, { x: 8, y: 8 }, { x: 8, y: -8 }, { x: 0, y: 0 }],
} as const;
export type PkTemplateName = keyof typeof PK_TEMPLATES;

/** Penalty-kill behaviour. All ASSUMPTION — tune. PRESSURE_GAP_FT / SHIFT_K / FORMATION_4 are the "box" style (see KILL). */
export const PK = {
  ANCHOR: { x: 72, y: 0 }, // ASSUMPTION — tune: centre of the PK shape (between the dots and the net)
  SHIFT_K: 0.35,           // ASSUMPTION — tune: fraction of (puck - anchor) the whole shape slides toward the puck
  PRESSURE_GAP_FT: 6,      // ASSUMPTION — tune: the nearest defender sits this far from the puck, on the puck->net line
  FORMATION_4: "box",      // ASSUMPTION — tune: 4-man PK shape
  CLEAR_P: 0.55,           // ASSUMPTION — tune (losing the puck has to cost, but not every time: about half the possessions end in a clear): P(PK clears the zone | PK possession)
  SH_CHANCE_P: 0.015,      // ASSUMPTION — tune (balance target: SH goals <= 3% of runs, pacing.test.ts): P(PK gets a shorthanded chance | PK possession)
  SH_GOAL_P: 0.2,          // ASSUMPTION — tune: P(goal | shorthanded chance)
  EN_GOAL_P: 0.5,          // ASSUMPTION — tune: P(goal | PK shoots at an empty net)
  EN_CLEAR_GOAL_P: 0.08,   // ASSUMPTION — tune: P(a clear slides into the empty net)
  BEHIND_X: 82,            // ASSUMPTION — tune: with the puck behind the net the kill packs in as if it were here
  BEHIND_Y_SHARE: 0.5,     // ASSUMPTION — tune: ...and follows it from post to post this much
} as const satisfies { FORMATION_4: PkTemplateName } & Record<string, unknown>;

/**
 * Kill styles. All ASSUMPTION — tune. SHAPE_4: 4-man shape (3- and 5-man kills keep triangle / five).
 * GAP_FT: how close the pressuring defender gets. SHIFT_K: how far the shape slides with the puck.
 * LAG: weight of the shape for the PREVIOUS puck spot right after a pass (the late box). PASS_S: seconds a
 * PP pass takes (a press rushes the play). PRESS_LOGIT: added to the logit of passes and skates by a
 * carrier the kill has settled on; it fades by LAG right after a pass.
 * box = passive, protects the slot, gives the points; diamond = takes the top, gives the low seams;
 * press = chases the puck, hard on a carrier who holds it, latest to recover.
 */
export const KILL = {
  box: { SHAPE_4: PK.FORMATION_4, GAP_FT: PK.PRESSURE_GAP_FT, SHIFT_K: PK.SHIFT_K, LAG: 0.45, PASS_S: 4, PRESS_LOGIT: 0 },
  diamond: { SHAPE_4: "diamond", GAP_FT: 6, SHIFT_K: 0.12, LAG: 0.5, PASS_S: 4, PRESS_LOGIT: 0 },
  press: { SHAPE_4: "box", GAP_FT: 4, SHIFT_K: 0.5, LAG: 0.75, PASS_S: 3, PRESS_LOGIT: -0.7 },
} as const satisfies Record<string, { SHAPE_4: PkTemplateName; GAP_FT: number; SHIFT_K: number; LAG: number;
  PASS_S: number; PRESS_LOGIT: number }>;
export type KillStyle = keyof typeof KILL;
export const KILL_STYLES = ["box", "diamond", "press"] as const satisfies readonly KillStyle[];

/** How late the goalie and the box are when the puck arrives (tempo.ts). All ASSUMPTION — tune. */
export const TEMPO = {
  FULL_SWEEP: 0.62,   // ASSUMPTION — tune: slide (share of the crease) that beats the goalie fully; half wall to far circle is 0.64
  SWEEP_POW: 1.3,     // ASSUMPTION — tune: > 1 makes short passes move him little
  PASS_LATE_MIN: 0.1, // ASSUMPTION — tune: any pass catches him a little (depth, not angle)
  REBOUND_LATE: 0.5, // ASSUMPTION — tune: a rebound or loose puck won in tight
  SET_PLAY_LATE: 0.2, // ASSUMPTION — tune: extra lateness when the shot is committed with the pass
  SET_PLAY_LAG: 0.12, // ASSUMPTION — tune: extra box lag for the same reason
  LAG_MAX: 0.95,      // ASSUMPTION — tune: cap on the box lag
  TIGHT_FT: 20,       // ASSUMPTION — tune: a puck recovered this close to the net counts as a rebound chance
  NET_FT: 10,         // ASSUMPTION — tune: "at the net front"
  NET_LOGIT: -0.5,    // ASSUMPTION — tune: added to the logit of a pass or carry to the net front (sticks, bodies, the goalie)
  BUILD_MAX: 3,        // ASSUMPTION — tune: moves in a row that still stretch the kill further
  BUILD_LAG: 0.12,     // ASSUMPTION — tune: extra box lag per move in a row after the first
  BUILD_LATE: 0.13,    // ASSUMPTION — tune: extra goalie lateness per move in a row after the first
  BEHIND_LATE: 0.75,    // ASSUMPTION — tune: a pass out from behind the net: he has to find it, then find the shooter
  CARRY_LAG: 0.7,      // ASSUMPTION — tune: share of a pass's box lag that a carry causes
  CARRY_LATE: 0.8,     // ASSUMPTION — tune: share of a pass's goalie lateness that a carry across him causes
  RIM_LATE: 0.1,       // ASSUMPTION — tune: a rim is slow: he is there before it is
  CREASE_HALF_FT: 3,  // half of the 6 ft goal mouth (NHL rulebook): how far across the goalie can stand
} as const;

/**
 * Multiplier on P(goal | unblocked) from the state of the goalie. All ASSUMPTION — tune. SET and LATE are about half again
 * what would match the NHL, on purpose: at real rates somebody new to the game scores on one power play in seven and
 * gives up. The How it works page says so.
 */
export const QUALITY = {
  SET: 1.15,            // ASSUMPTION — tune: goalie set, no screen (base rates average set and late goalies)
  LATE: 3,              // ASSUMPTION — tune: goalie fully late, one-timer
  CROWD: 0.62,          // ASSUMPTION — tune: quality lost per defender standing on the shooter
  CROWD_SIGMA_FT: 10,  // ASSUMPTION — tune: how close a defender must be to bother him
  CROWD_NET: 0.3,      // ASSUMPTION — tune: the net-front man always has about one defender on him
  CROWD_LOOSE: 0.7,    // ASSUMPTION — tune: share of that crowding left on a rebound, before anyone finds a stick
  CROWD_MIN: 0.2,      // ASSUMPTION — tune: floor of the crowding factor
  SCREEN: 1.2,         // ASSUMPTION — tune: a teammate at the net front on a shot from distance
  SCREEN_MIN_FT: 25,   // ASSUMPTION — tune: distance from which the screen counts
  ANGLE_MIN: 0.35,     // ASSUMPTION — tune: shot from the goal line (no angle at all)
  ANGLE_FULL_COS: 0.8, // ASSUMPTION — tune: cos of the shot angle from which the angle no longer costs anything
  OPEN_SIDE: 0.25,     // ASSUMPTION — tune: +/- on corners on the side a fully late goalie has not reached / still covers
} as const;

/** Which shots make sense from where (tempo.legalShots). All ASSUMPTION — tune. */
export const SHOT_RANGE = { SLAP_MIN_FT: 20, BACKHAND_MAX_FT: 25, TIP_MAX_FT: 15 } as const;
/** ASSUMPTION — tune: longest carry offered as one call. */
export const SKATE_MAX_FT = 34;

/**
 * Offensive-zone bounds for clamping positions. ASSUMPTION — tune: blue line from BLUE_LINE_X_FT,
 * end boards at x = 100 (200 ft rink), half-width 42.5 ft (85 ft rink); corners are not rounded.
 */
export const OZ_BOUNDS = {
  X_MIN: 25,       // ASSUMPTION — tune: blue line (pipeline/config.py BLUE_LINE_X_FT)
  X_MAX: 100,      // ASSUMPTION — tune: end boards
  Y_ABS_MAX: 42.5, // ASSUMPTION — tune: rink half-width
} as const;

/**
 * What a man on skates can reach: the boards less a yard, with rounded corners, and round the net, not through it.
 * Corner radius 28 ft and net depth 40 in: NHL rulebook. The margins are ASSUMPTION — tune.
 */
export const RINK = {
  X_MIN: 27, X_MAX: 97, Y_ABS_MAX: 39, CORNER_R: 28, CORNER_MARGIN: 3,
  NET_X0: 88, NET_X1: 93.5, NET_HALF_Y: 3.5,
} as const;

/** Duration of each simulated event (integer s). All ASSUMPTION — tune. */
export const TIME = {
  RIM_S: 4,           // ASSUMPTION — tune: a puck rimmed round to the far wall
  SHOT_S: 2,          // ASSUMPTION — tune: a shot to its outcome (hurried at the horn: tempo.shotSeconds)
  FACEOFF_S: 2,       // ASSUMPTION — tune: a faceoff to possession
  LOOSE_S: 2,         // ASSUMPTION — tune: a loose-puck battle
  PK_POSSESSION_S: 2, // ASSUMPTION — tune: PK holds the puck before clearing / chance
  REGROUP_S: 10,      // ASSUMPTION — tune: PP retrieves a cleared puck and regroups in its own end
  ENTRY_S: 3,         // ASSUMPTION — tune: a zone entry attempt
  SETUP_S: 4,         // ASSUMPTION — tune: set up in formation after a clean entry
  BREAKOUT_S: 3,      // ASSUMPTION — tune: a breakout attempt
} as const;
export const SKATE_SPEED_FPS = 10; // ASSUMPTION — tune: carry speed in ft/s (with the puck, under pressure)
/** Minimum time for the PP to get back in after a clear. Derived from TIME (ASSUMPTION — tune). */
export const CLEAR_REENTRY_MIN_S = TIME.REGROUP_S + TIME.ENTRY_S + TIME.SETUP_S;

/** Who recovers a contested puck. All ASSUMPTION — tune. */
export const RECOVERY = {
  PASS_INTERCEPT_P: 0.4, // ASSUMPTION — tune: P(PK picks off | failed pass) (else loose)
  LOOSE_PP_P: 0.55,      // ASSUMPTION — tune: P(PP wins a loose puck)
  BLOCKED_PP_P: 0.3,     // ASSUMPTION — tune: P(PP recovers its own blocked shot)
  MISS_PP_P: 0.35,       // ASSUMPTION — tune: P(PP recovers its own missed shot (end-boards rim))
  SAVE_FREEZE_P: 0.5,    // ASSUMPTION — tune: P(goalie freezes a save -> faceoff)
  REBOUND_PP_P: 0.3,     // ASSUMPTION — tune: P(PP recovers a live rebound)
} as const;

/** Faceoffs. */
export const FACEOFF = {
  PRIOR_RATE: 0.5,    // ASSUMPTION — tune: win rate when no rating; source pipeline/config.py FACEOFF_PRIOR_RATE
  LOSS_CLEAR_P: 0.35, // ASSUMPTION — tune: P(PK clears straight off a PP faceoff loss)
} as const;

/** Zone entries. All ASSUMPTION — tune. */
export const ENTRY = {
  CARRY_P: 0.85,        // ASSUMPTION — tune: P(controlled carry-in succeeds)
  DROP_P: 0.8,          // ASSUMPTION — tune: P(drop-pass entry succeeds)
  DUMP_RECOVER_P: 0.3, // ASSUMPTION — tune: P(PP recovers its dump-in)
  /**
   * Lane offsets added to the logit of the method's success p. ASSUMPTION — tune. The PK is assumed to
   * shade toward the side the PP last set up on (RunState.formationSide = "strong"), so the opposite
   * lane ("weak") is likelier and the shaded lane harder; "middle" is neutral, which also keeps the odds
   * of calls that omit the lane identical to the pre-lane model.
   */
  LANE_LOGIT: { weak: 0.3, middle: 0, strong: -0.3 },
  P_FLOOR: 0.05, // ASSUMPTION — tune: lowest entry success p after the lane offset
  P_CAP: 0.95,   // ASSUMPTION — tune: highest entry success p after the lane offset
} as const;

/** Breakouts after the PK clears (only asked when settings.askEveryTouch). All ASSUMPTION — tune. */
export const BREAKOUT = {
  CARRY_P: 0.8, // ASSUMPTION — tune: P(carry breakout gets through the neutral zone)
  PASS_P: 0.9,  // ASSUMPTION — tune: P(breakout pass connects)
  RIM_P: 0.78,  // ASSUMPTION — tune: P(rim breakout reaches a PP stick)
} as const;

/** ASSUMPTION — tune: a set play is offered only when its receiver can reach the play spot within this distance. */
export const SET_PLAY_MAX_SPOT_DIST_FT = 15; // half wall -> circle top is 14.6 ft
/**
 * Probabilities are compared as integers, Math.round(p * PROB_QUANTUM) vs a uint32 draw scaled to
 * the same range. The PRNG is integer-exact, but probabilities use Math.exp/Math.log, which engines
 * approximate; quantising makes a cross-engine draw flip very unlikely, not impossible. The server
 * replay is authoritative for official scores. ASSUMPTION — tune (resolution only).
 */
export const PROB_QUANTUM = 1_000_000;
export const MAX_CALLS_PER_RUN = 400;      // ASSUMPTION — tune: hard cap on player calls in one run (abuse guard)
export const MAX_AUTO_STEPS_PER_CALL = 50; // ASSUMPTION — tune: base loop guard on auto steps after one call; sim.ts adds one step per remaining PP second
/**
 * Faceoff dots used by the sim (ft). ASSUMPTION — tune: end-zone dots ~20 ft out from the goal line
 * and ~22 ft off centre (same rink assumption as OZ_SPOTS); centre ice is the coordinate origin.
 */
export const FACEOFF_DOTS = {
  oz_left: { x: 69, y: 22 },   // ASSUMPTION — tune
  oz_right: { x: 69, y: -22 }, // ASSUMPTION — tune
  centre: { x: 0, y: 0 },      // origin by definition
} as const;
export const OPENING_FACEOFF_LEFT_P = 0.5; // ASSUMPTION — tune: P(a run's opening OZ faceoff is on the left dot)

// ---------------------------------------------------------------------------------------------
// Grading (grader.ts, bench.ts). Values are goals; 1 point = 0.01 goals.

export const POINTS_PER_GOAL = 100;
/** Points lost against the best call, up to and including. Above COSTLY = "miss". ASSUMPTION — tune. */
export const GRADE_MAX_LOSS_PTS = { BEST: 0.75, CLOSE: 3, COSTLY: 8 } as const;
/**
 * Simulated benches. Each has one skill: a softmax temperature (goals) on the graded values, spread
 * log-uniformly from T_SHARP to T_LOOSE. ASSUMPTION — tune.
 */
export const BENCH = {
  COUNT: 2000,
  T_SHARP: 0.006,
  T_LOOSE: 0.1, // median 0.024
  /** The final score counts as this many standard deviations of the benches' lost points per net goal. */
  RESULT_SD: 0.6,
  /** A result counts for at most this many goals either way. */
  RESULT_CAP: 1,
  P_GOAL_MIN: 0.01, // ASSUMPTION — tune: a bench's own chance of a goal is its value left after its lost points, kept in this range
  P_GOAL_MAX: 0.9,
} as const;
