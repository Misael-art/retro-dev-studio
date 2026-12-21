/* Linux host test. Only the video and input drivers are replaced. The room
   table and the update/draw code below come from the actual SDCC emission. */
#include <assert.h>
#include <stdio.h>
#include <string.h>
#define START_ROOM 0
#define MODE4 1
#define START_GAME void game_main(void)
#define BTN_LEFT 1
#define BTN_RIGHT 2
#define BTN_JUMP 4
#define BTN_DOWN 8
#define buttons() 0
#define open_video() ((void)0)
#define reveal() ((void)0)
#define background(n) assert((n)>=6 && (n)<=48)
#define lightning(n) ((void)(n))
static unsigned char lines[208], count, peak, most;
static void begin_draw(void) {
    memset(lines,0,sizeof lines);
    count=0;
}
static void commit_draw(void) { if(most<count) most=count; }
static void patch_map(int bank,int slot,int x,int y,int size) {
    assert(bank>=8 && bank<=50 && 416+slot<512);
    assert(size>=2 && size<=3 && x+size<=32 && y+size<=24);
}
static void tiles(int page,int from,int slot,int length) {
    assert(page>=0 && page<51);
    assert(from>=0 && from+length<=512);
    assert(slot>=0 && slot+length<=144);
}
static void line(int x,int y,int slot,int width) {
    assert(x>=0 && x+8*width<=256 && y>=0 && y+8<=208);
    assert(slot>=64 && slot+width<=144);
    count+=width;
    assert(count<=64);
    for(int i=y;i<y+8;i++) {
        lines[i]+=width;
        if(peak<lines[i]) peak=lines[i];
        assert(lines[i]<=8);
    }
}

#include "game.inc"

static void advance(int buttons_now) {
    step_level(buttons_now);
    draw_level();
    animate_level();
    assert(wind_pose<112 && room_id<15 && hearts<=3 && energy<=160);
}

static int jump_height(int held) {
    new_game();
    int top=spr_saci_y;
    for(int i=0;i<64;i++) {
        advance(i<held?BTN_JUMP:0);
        if(spr_saci_y<top) top=spr_saci_y;
    }
    assert(spr_saci_on_ground);
    return 120-top;
}

int main(void) {
    assert(jump_height(28)>jump_height(1)+32);
    new_game();
    for(int i=0;i<55;i++) advance(BTN_DOWN);
    assert(wind_mode==WIND_SPIN);
    for(int i=0;i<38;i++) advance(0);
    assert(wind_mode==WIND_REST);
    enter_room(2,0);
    invincible=0;
    spr_saci_x=foe_x-6;
    advance(0);
    assert(hearts==2 && wind_mode==WIND_HIT);
    for(int i=0;i<45;i++) advance(0);
    assert(hearts==2 && wind_mode==WIND_REST);
    enter_room(2,0);
    spr_saci_x=foe_x-6;
    wind_mode=WIND_SPIN;
    advance(BTN_DOWN);
    assert(gone[2] && wind_mode==WIND_FADE && hearts==2);
    enter_room(10,0);
    spr_saci_x=raft_x;
    spr_saci_y=80;
    advance(0);
    assert(grounded_raft);
    int offset=spr_saci_x-raft_x;
    for(int i=0;i<20;i++) advance(0);
    assert(spr_saci_x-raft_x==offset);
    enter_room(9,0);
    spr_saci_x=room[26];
    spr_saci_y=room[27]-48;
    spr_saci_vel_y=64;
    advance(0);
    assert(spring && spr_saci_vel_y<0);
    saved=1;
    hearts=1;
    enter_room(10,0);
    invincible=0;
    spr_saci_x=106;
    spr_saci_y=155;
    advance(0);
    for(int i=0;i<45;i++) advance(0);
    assert(room_id==6 && hearts==3);
    new_game();
    unsigned visited=0;
    for(int tick=0;tick<3800 && !won;tick++){
        advance(BTN_RIGHT | (tick%47<32?BTN_JUMP:0));
        visited |= 1u<<room_id;
    }
    printf("Vale · visitadas=%04x flores=%u segredos=%u portal=%u escaneamento=%u SAT=%u\n",
            visited,flowers,secrets,won,peak,most);
    assert(visited==0x7fff && won && saved && flowers<=58 && flowers>30);
    for(int i=0;i<44;i++) advance(0);
    advance(BTN_JUMP);
    assert(!won && !room_id && !flowers && !secrets && !saved);
    for(int n=0;n<15;n++){
        new_game();
        enter_room(n,0);
        for(int t=0;t<256;t++){
            wind_clock=t;
            wildlife();
            for(int y=16;y<=153;y+=2) {
                spr_saci_y=y;
                draw_level();
            }
        }
    }
    return 0;
}
