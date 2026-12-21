export const CELL_SIZE = 1.0;
export const WALL_HEIGHT = 1.0;
export const BALL_RADIUS = 0.3;

export const PORTAL_HOLE_RADIUS = 0.40;
export const PORTAL_TRIGGER_RADIUS = 0.38;
export const PORTAL_TRIGGER_Y = -0.42;

export const TRAP_HOLE_RADIUS = 0.45;
export const TRAP_TRIGGER_Y = -0.60;

export const BLACK_HOLE_MAX_RADIUS = 0.45;
export const BLACK_HOLE_WALL_CLEARANCE = 0.47;
export const BLACK_HOLE_OPEN_DURATION = 0.32;
export const BLACK_HOLE_MAX_CAPTURE_SECONDS = 0.72;
export const BLACK_HOLE_CAMERA_FOV_PULL = -2.8;

export const DROP_DISTANCE = 28.0;

export const FIXED_DT = 1 / 240;
export const MAX_FRAME_DT = 0.05;

export const GRAVITY_Y = -30.0;
export const TRANSITION_FALL_GRAVITY_Y = -45.0;

export const DESKTOP_GRAVITY_HORIZONTAL = 23.0;
export const DESKTOP_BOARD_MAX_TILT_RAD = (16 * Math.PI) / 180;
export const DESKTOP_BOARD_LERP_60 = 0.11;

export const MOBILE_BOARD_MAX_TILT_RAD = (18 * Math.PI) / 180;
export const MOBILE_BOARD_LERP_60 = 0.1;
export const MOBILE_GRAVITY_HORIZONTAL = 28.0;
export const MOBILE_TILT_DEADZONE_DEG = 2.0;
export const MOBILE_TILT_MAX_ANGLE_DEG = 32.0;
export const MOBILE_TILT_SMOOTH_TAU_S = 0.045;
export const MOBILE_JOYSTICK_GRAVITY_HORIZONTAL = 24.0;
export const MOBILE_JOYSTICK_DEADZONE = 0.08;
export const MOBILE_MOTION_PROBE_MS = 700;

export const BOARD_RETURN_LERP_60 = 0.08;
export const NEXT_BOARD_LERP_60 = 0.1;

export const GRAVITY_LERP_IDLE_DESKTOP_60 = 0.21;
export const GRAVITY_LERP_IDLE_MOBILE_60 = 0.15;
export const GRAVITY_LERP_TRANSITION_60 = 0.1;

export const CAMERA_HEIGHT = 20.0;
export const TRANSITION_CAMERA_HEIGHT_BOOST = 2.5;
export const DEFAULT_CAMERA_FOV = 40.0;
export const TRANSITION_FOV_BOOST = 6.0;

export const REVEAL_RADIUS_MIN = 2.0;
export const REVEAL_RADIUS_SPAN = 16.0;
export const REVEAL_SOFTNESS = 3.25;

export const SHADOW_HANDOFF_ACTIVE_OPACITY = 0.01;
export const TRANSITION_LANDING_SOFT_RANGE = 4.5;
export const FALL_VISUAL_DAMP_UP = 12.0;
export const FALL_VISUAL_DAMP_DOWN = 4.25;

export const SLOT_MAX_WALLS = 512;
export const SLOT_MAX_FLOORS = 512;
export const SLOT_MAX_PORTALS = 8;
export const SLOT_MAX_TRAPS = 48;
export const SLOT_MAX_RELAYS = 8;
export const SLOT_MAX_FRAGILE = 40;
export const SLOT_MAX_BOOSTS = 24;
export const SLOT_MAX_BUMPERS = 16;
export const SLOT_MAX_TELEPORTERS = 8;
export const SLOT_MAX_LASERS = 24;
export const SLOT_MAX_CRYOS = 48;

export const RELAY_TRIGGER_RADIUS = 0.44;
export const RELAY_COLLECT_ANIM_SECONDS = 0.85;
export const KEY_PICKUP_PULSE_SECONDS = 0.72;
export const FRAGILE_HOLE_RADIUS = 0.44;
export const FRAGILE_COLLAPSE_SECONDS = 0.42;
export const FRAGILE_RESPAWN_SECONDS = 3.4;
export const FRAGILE_REGEN_SECONDS = 0.35;
export const BOOST_ACCEL = 54.0;
export const BOOST_LANE_CENTER_ACCEL = 14.0;
export const BOOST_MAX_SPEED = 11.8;
export const BUMPER_RADIUS = 0.26;
export const BUMPER_RESTITUTION = 1.45;
export const BUMPER_MIN_BOUNCE_SPEED = 7.4;
export const BUMPER_MAX_BOUNCE_SPEED = 11.5;
export const TELEPORT_TRIGGER_RADIUS = 0.36;
export const TELEPORT_REARM_RADIUS = 0.56;
export const TELEPORT_COOLDOWN_SECONDS = 0.95;
export const TELEPORT_CAMERA_GLIDE_60 = 0.18;
export const TELEPORT_EXIT_MAX_SPEED = 4.6;
export const LASER_BEAM_HALF_WIDTH = 0.08;
export const CRYO_GRIP_SCALE = 0.42;
export const CRYO_LINEAR_DAMPING = 0.008;

export function expLerpFactor(factorAt60Hz: number, dt: number): number {
  if (dt <= 0) return 0;
  return 1 - Math.pow(1 - factorAt60Hz, dt * 60);
}
