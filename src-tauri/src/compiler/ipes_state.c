#define WIND_COURSE 1
/* Fixed-size state. Positions refer to the top left of the 32 x 48 cell.
   The floor, branches and items are read only from compiled room data. */
typedef unsigned char ip_byte;
static int spr_saci_x,spr_saci_y,spr_saci_vel_y;
static ip_byte spr_saci_on_ground;
static const ip_byte *room;
static ip_byte room_id, art_page, hearts, flowers, saved, energy, secrets;
static ip_byte gone[15], collected[15], invincible, pending_jump, grace;
static ip_byte ready_jump, grounded_raft, spring, freeze_ticks, won, flee;
static ip_byte cleared;
static ip_byte last_pose, loaded_foe, pose_slot, score_cache, heart_cache, power_cache;
static ip_byte checkpoint_cache, last_spring, last_item, petal;
static ip_byte foe_pose, seed_live, burst, hit_effect, previous_jump, sky;
static int foe_x, foe_y, bullet_x, bullet_y, raft_x, burst_x, burst_y;
static int x_speed, x_part, y_part;
static unsigned int elapsed_ticks;
