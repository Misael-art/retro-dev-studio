
/* Room record: entry x,y, control parameters, flower count and five pairs,
   enemy, raft, bonus, device, hazards, branches, butterfly, 32 heights and sprite mask. */
#define FLOWERS room[6]
#define FOE room[17]
#define RAFT room[21]
#define BONUS room[22]
#define DEVICE room[25]
#define STORM (room_id>=7 && room_id<=11)
#define BLASTING (wind_mode==WIND_SPIN || wind_mode==WIND_TURN)
#define HERO_X (spr_saci_x+16)
#define FEET (spr_saci_y+48)
#define upload(from,to,len) tiles(art_page,(from),(to),(len))
static const ip_byte flutter[]={0,1,2,3,2,1,0,0};
static const ip_byte breeze[]={0,1,2,3,4,5,4,3,2,1,0,0,1,2,1,0};
static const ip_byte flower_cycle[]={0,0,1,2,3,0,0,0};

static int wave(ip_byte t) {
    if(t<64) return t;
    if(t<192) return 128-(int)t;
    return (int)t-256;
}

static ip_byte contact(int x,int y,int w,int h) {
    return HERO_X+8>x && HERO_X-8<x+w && FEET>y && spr_saci_y+9<y+h;
}

static void effect(int x,int y,ip_byte hit) {
    burst=9;
    burst_x=x<0?0:(x>232?232:x);
    burst_y=y>166?166:y;
    hit_effect=hit;
}

static void hud(void) {
    ip_byte i,power;
    if (score_cache!=flowers) {
        upload(100,20,1);
        upload(100+flowers/10,21,1);
        upload(100+flowers%10,22,1);
        score_cache=flowers;
    }
    if(heart_cache!=hearts) {
        for(i=0;i<3;++i) upload(i<hearts?110:114,29+4*i,4);
        heart_cache=hearts;
    }
    power=(energy+31)>>5;
    if(power_cache!=power) {
        upload(118+power*6,23,6);
        power_cache=power;
    }
}

#ifdef MODE4
/* Spare enemy patterns 112..127 and the gap after the cloud 136..139.
   The underlying map is restored once, before the screen is enabled. */
#define PETAL_SLOT(i) ((i)==4?136:112+4*(i))
#define FLOATS(i) (room[72]&(1<<(i)))
#endif

static void flower_at(ip_byte i) {
    ip_byte phase;
    if(cleared&(1<<i)) return;
    if(collected[room_id]&(1<<i)) {
        upload(i*20+16,4*i,4);
        patch_map(art_page,4*i,room[7+i*2]>>3,room[8+i*2]>>3,2);
        cleared|=1<<i;
        return;
    }
    phase=flower_cycle[((wind_clock>>2)+i)&7];
#ifdef MODE4
    if(FLOATS(i)) {
        upload(i*20+phase*4,PETAL_SLOT(i),4);
        return;
    }
#endif
    upload(i*20+phase*4,4*i,4);
}

static void devices(void) {
    ip_byte done,phase;
    if(BONUS) {
        done=collected[room_id]&32;
        if(last_item!=done) {
            if(BONUS==1) upload(done?402:392,41,9);
            else upload(done?402:392,53,4);
            if(done) patch_map(art_page,BONUS==1?41:53,room[23]>>3,room[24]>>3,BONUS==1?3:2);
            last_item=done;
        }
    }
    if (DEVICE==1) {
        phase=spring>7?1:(spring>4?2:(spring?3:0));
        if(phase!=last_spring) {
            upload(342+phase*12,41,10);
            last_spring=phase;
        }
    }
    if (DEVICE==2 && saved!=checkpoint_cache) {
        upload(saved?354:342,41,12);
        checkpoint_cache=saved;
    }
}

static void upload_pose(void) {
    ip_byte pose,bank;
    if(wind_pose==last_pose) return;
    last_pose=wind_pose;
    pose=last_pose;
    bank=0;
    while(pose>=21) { pose-=21; ++bank; }
    /* The SAT still points to the previous frame throughout the transfer. */
    pose_slot=pose_slot==64?88:64;
    tiles(bank,((unsigned int)pose)*24,pose_slot,24);
}

static void atmosphere(void) {
    ip_byte phase;
    phase=(wind_clock>>2)&3;
    if(room_id==0) upload(270+phase*4,56,4);
    if(room_id==14) upload(270+phase*4,56,3);
    if(room_id==10 || room_id==13) upload(270+phase*4,56,2);
    if(room[39]) upload(231+flutter[(wind_clock>>3)&7]*4,140,4);
    upload(286+breeze[(wind_clock>>3)&15]*4,60,4);
}

static void enter_room(ip_byte number,ip_byte reverse) {
    ip_byte i;
    room_id=number;
    room=rooms[number];
    art_page=8+number*3;
    spr_saci_x=reverse?218:room[0];
    spr_saci_y=reverse?room[40+29]-48:room[1];
    spr_saci_vel_y=x_speed=x_part=y_part=0;
    spr_saci_on_ground=(FEET==room[40+(HERO_X>>3)]);
    wind_mode=wind_age=wind_clock=wind_lock=wind_pose=wind_air=wind_land=0;
    wind_hop=wind_speed=0;
    wind_left=reverse;
    invincible=28;
    pending_jump=grounded_raft=freeze_ticks=burst=seed_live=flee=0;
    ready_jump=spring=petal=foe_pose=won=cleared=0;
    grace=spr_saci_on_ground?6:0;
    elapsed_ticks=0;
    sky=number<3 || number==7 || number==14;
    foe_x=room[18]; foe_y=room[19]; raft_x=room[20];
    checkpoint_cache=last_spring=last_item=255;
    score_cache=heart_cache=power_cache=loaded_foe=last_pose=255;
    pose_slot=88;
    background(art_page-2);
    for(i=0;i<FLOWERS;++i) {
#ifdef MODE4
        if(FLOATS(i) && !(collected[room_id]&(1<<i))) {
            upload(i*20+16,4*i,4);
            patch_map(art_page,4*i,room[7+i*2]>>3,room[8+i*2]>>3,2);
        }
#endif
        flower_at(i);
    }
    if(RAFT) upload(218,128,12);
    else if(sky) upload(260,128,8);
    else if(STORM) upload(268,128,1);
    if(FOE==3) upload(230,140,1);
    if(FOE) { upload(154,112,FOE==2?16:9);loaded_foe=0; }
    else if(!room[39]) upload(256,140,4);
    if(!FOE && !room[72]) upload(247,112,9);
    atmosphere();
    devices();
    hud();
    upload_pose();
    begin_draw();
    commit_draw();
    reveal();
}

static void new_game(void) {
    ip_byte i;
    for(i=0;i<15;++i) collected[i]=gone[i]=0;
    hearts=3; flowers=secrets=saved=previous_jump=0;
    energy=160;
    enter_room(START_ROOM,0);
}

static void respawn(void) {
    if(hearts) enter_room(room_id,0);
    else {
        hearts=3;energy=160;
        enter_room(saved?6:START_ROOM,0);
    }
}

static void hurt(void) {
    if(invincible || won) return;
    --hearts;
    invincible=84;
    wind_mode=WIND_HIT;
    wind_pose=108; wind_age=0;
    wind_lock=1;
    spr_saci_vel_y=-50;
    spr_saci_on_ground=grace=grounded_raft=0;
    freeze_ticks=4;
    effect(spr_saci_x+5,spr_saci_y+16,1);
}

static void land(int surface,int old,int x,int width,ip_byte kind) {
    if(HERO_X<x-4 || HERO_X>=x+width+4 || old>surface || FEET<surface) return;
    spr_saci_y=surface-48;
    y_part=spr_saci_vel_y=0;
    spr_saci_on_ground=1;
    grounded_raft=kind==1;
    if(kind==2) {
        spring=11;
        spr_saci_on_ground=grace=0;
        spr_saci_vel_y=-139;
        wind_land=0;
    }
}

/* Quarter-pixel acceleration, six-tick input queue and ledge grace.
   Negative Y velocity is in sixteenths of a pixel, as in the UGDM graph. */
static void movement(unsigned int pad) {
    int goal,old,step,top,delta;
    ip_byte i,was_down;
    was_down=spr_saci_on_ground;
    goal=0;
    if(pad&BTN_RIGHT) goal=room[3]*4;
    if(pad&BTN_LEFT) goal=-room[2]*4;
    if((goal<0 && x_speed>0)||(goal>0 && x_speed<0)) x_speed=0;
    if(x_speed<goal) x_speed+=2;
    if(x_speed>goal) x_speed-=2;
    if(grounded_raft) spr_saci_x+=raft_x-wind_old_x;
    wind_old_x=spr_saci_x;
    x_part+=x_speed;
    step=x_part/4;
    x_part-=step*4;
    spr_saci_x+=step;
    if(STORM && !was_down && (wind_clock&64) && !(wind_clock&1)) {
        if(room_id==8 || room_id==11) --spr_saci_x; else ++spr_saci_x;
    }
    if(was_down) grace=6;
    else if(grace) --grace;
    if(ready_jump) pending_jump=6;
    if(pending_jump && grace && wind_mode!=WIND_HIT) {
        spr_saci_vel_y=-(int)room[4]-8;
        y_part=0;
        grace=pending_jump=spr_saci_on_ground=0;
    }
    if(pending_jump) --pending_jump;
    if(!(pad&BTN_JUMP) && spr_saci_vel_y< -42 && !spring) spr_saci_vel_y=-42;
    if((wind_clock&1) && BLASTING && energy) --energy;
    if(!energy && BLASTING) wind_lock=1;
    if(!(pad&BTN_DOWN) && energy<160) ++energy;
    wind_step((pad&BTN_DOWN) && energy);
    if(wind_mode==WIND_HIT && wind_age<13 && wind_left) {
        spr_saci_x=wind_old_x+2;
        if(spr_saci_x>224) spr_saci_x=224;
    }
    old=FEET;
    top=room[40+(HERO_X>>3)];
    if(top && old>top+3 && (was_down || old-top<48)) {
        spr_saci_x=wind_old_x;
        if(spr_saci_x<0) spr_saci_x=0;
        if(spr_saci_x>224) spr_saci_x=224;
        top=room[40+(HERO_X>>3)];
    }
    y_part+=spr_saci_vel_y;
    delta=y_part/16;
    y_part-=delta*16;
    spr_saci_y+=delta;
    if(spr_saci_y<16) {spr_saci_y=16; y_part=spr_saci_vel_y=0;}
    if(spr_saci_vel_y<128) spr_saci_vel_y+=room[5]>>2;
    spr_saci_on_ground=grounded_raft=0;
    if(delta>=0) {
        if(top) land(top,old,0,256,0);
        for(i=32;i<38;i+=2) if(room[i+1]) land(room[i+1],old,room[i],64,0);
        if(RAFT) land(RAFT+4,old,raft_x,48,1);
        if(DEVICE==1) land(room[27]+3,old,room[26],40,2);
    }
    if(!was_down && spr_saci_on_ground) effect(spr_saci_x+8,FEET-15,0);
}

static void wildlife(void) {
    int dx;
    ip_byte age;
    wind_old_x=raft_x;
    raft_x=room[20]+wave(wind_clock*2)/3;
    if(!FOE) return;
    if(gone[room_id]) {
        if(flee) {
            foe_x+=wind_left?-3:3;
            foe_y+=flee>8?-2:2;
            --flee;
        }
        return;
    }
    foe_pose=(wind_clock>>3)&3;
    if(FOE==1) {
        foe_x=room[18]+wave(wind_clock*2);
    } else if(FOE==2) {
        foe_x=room[18]+wave(wind_clock);
        foe_y=room[19]+wave(wind_clock*3)/3;
    } else {
        age=wind_clock&127;
        foe_pose=age<44?0:(age<56?1:(age<75?2:(age<95?3:1)));
        if(age==75) {bullet_x=foe_x; bullet_y=foe_y+5; seed_live=1;}
        if(seed_live) {
            bullet_x-=2;
            if(bullet_x<=0) seed_live=0;
        }
    }
    if(foe_x<0) foe_x=0;
    if(foe_x>224) foe_x=224;
    dx=FOE==2?28:20;
    if(contact(foe_x+2,foe_y+4,dx,dx)) {
        if(BLASTING || (spr_saci_vel_y>0 && FEET<foe_y+14)) {
            gone[room_id]=1;
            flee=16; seed_live=0; freeze_ticks=4;
            effect(foe_x,foe_y,1);
            if(BLASTING) {
                wind_mode=WIND_FADE; wind_age=0; wind_lock=1;
                energy=energy>24?energy-24:0;
            } else {spr_saci_vel_y=-76; grace=spr_saci_on_ground=0;}
        } else hurt();
    }
    if(seed_live && contact(bullet_x,bullet_y,8,8)) {
        seed_live=0;
        if(BLASTING) effect(bullet_x,bullet_y,1);
        else hurt();
    }
}

static void interact(void) {
    ip_byte i,x,y;
    for(i=0;i<FLOWERS;++i) {
        if(collected[room_id]&(1<<i)) continue;
        x=room[7+i*2]; y=room[8+i*2];
        if(contact(x,y,16,16)) {
            collected[room_id]|=1<<i;
            ++flowers;
            energy=energy>144?160:energy+16;
            petal=i;
            effect(x-4,y-4,1);
        }
    }
    if(BONUS && !(collected[room_id]&32) && contact(room[23],room[24],20,20)) {
        collected[room_id]|=32;
        if(BONUS==1) {++secrets;energy=160;}
        else if(hearts<3) ++hearts;
        effect(room[23],room[24],1);
    }
    if(DEVICE==2 && !saved && HERO_X>=room[26]) {saved=1;hearts=3;energy=160;}
    for(i=28;i<=30;i+=2) if(room[i+1] && contact(room[i]+1,room[i+1]+5,22,11)) hurt();
    if(DEVICE==3 && HERO_X>=room[26]-11 && FEET>=room[27]-25) {
        won=1;
        wind_mode=WIND_REST;
        wind_pose=111;
        effect(room[26]-12,room[27]-61,1);
    }
}

static void step_level(unsigned int pad) {
    ready_jump=(pad&BTN_JUMP) && !previous_jump;
    previous_jump=(pad&BTN_JUMP)!=0;
    if(won) {
        ++wind_clock;
        if(won<40) ++won;
        if(won==40 && ready_jump) new_game();
        return;
    }
    if(freeze_ticks) {--freeze_ticks;return;}
    ++elapsed_ticks;
    if(invincible) --invincible;
    if(spring) --spring;
    if(burst) --burst;
    if(!hearts && wind_mode!=WIND_HIT) {respawn();return;}
    wildlife();
    movement(pad);
    interact();
    if(spr_saci_y>=154) {
        if(hearts && !invincible) --hearts;
        respawn();
        return;
    }
    if(!won && hearts && wind_mode!=WIND_HIT) {
        if(spr_saci_x==224 && room_id<14 && (pad&BTN_RIGHT)) enter_room(room_id+1,0);
        else if(!spr_saci_x && room_id && (pad&BTN_LEFT)) enter_room(room_id-1,1);
    }
}

/* Reserve four columns on every Saci line. On Mode 4 the two outer
   outriggers disappear behind the hero only while crossing the raft.
   Decorative objects never evict the character or a projectile. */
static void actor(int x,int y,ip_byte slot,ip_byte w,ip_byte h) {
    while(h) {
        if(x>=0 && x+w*8<=256 && y>=16 && y<192) line(x,y,slot,w);
        slot+=w; y+=8; --h;
    }
}

static void draw_level(void) {
    int x,y;
    ip_byte i;
    begin_draw();
    if(invincible<28 || wind_mode==WIND_HIT || (wind_clock&4))
        actor(spr_saci_x,spr_saci_y,pose_slot,4,6);
    if(FOE && (!gone[room_id] || flee)) {
        i=FOE==2?4:3;
        actor(foe_x,foe_y,112,i,i);
    }
    if(seed_live) actor(bullet_x,bullet_y,140,1,1);
    if(RAFT) {
        for(i=0;i<2;++i) {
            y=RAFT+i*8;
#ifdef MODE4
            if(y<FEET && y+8>spr_saci_y) {
                line(raft_x+8,y,129+i*6,4);
                continue;
            }
#endif
            line(raft_x,y,128+i*6,3);
            line(raft_x+24,y,131+i*6,3);
        }
    }
    if(sky) actor(102+wave(elapsed_ticks>>2),24,128,4,2);
    else if(STORM && !RAFT) {
        for(i=0;i<4;++i) actor((wind_clock+i*53)&239,24+8*i,128,1,1);
    }
    if(room[39]) {
        x=room[38]+wave(wind_clock*2)/5;
        /* Seven pixels either way, as reserved by flower_mask. */
        y=room[39]+wave(wind_clock*3)/9;
        actor(x,y,140,2,2);
    }
#ifdef MODE4
    if(room[72]) {
        for(i=0;i<FLOWERS;++i) {
            if(FLOATS(i) && !(collected[room_id]&(1<<i)))
                actor(room[7+2*i],room[8+2*i],PETAL_SLOT(i),2,2);
        }
    }
#endif
    if(burst && !FOE && !RAFT && !room[39] && burst_y>=56) {
        if(hit_effect) actor(burst_x,burst_y,112,3,3);
        else actor(burst_x,burst_y,140,2,2);
    }
    if(won) {
        actor(room[26]-12+wave(wind_clock*4)/3,room[27]-68,112,3,3);
        for(i=0;i<secrets;++i) actor(56+i*104,56,112,3,3);
    }
    commit_draw();
}

static void animate_level(void) {
    ip_byte size;
    if(STORM && (wind_clock==94 || wind_clock==97)) lightning(wind_clock==94);
    if(FOE && loaded_foe!=foe_pose && !gone[room_id]) {
        size=FOE==2?16:9;
        upload(154+foe_pose*size,112,size);
        loaded_foe=foe_pose;
    }
    if(petal<FLOWERS) flower_at(petal);
    if(++petal>=FLOWERS) petal=0;
    devices();
    hud();
    if((wind_clock&3)==1) atmosphere();
    upload_pose();
}

START_GAME {
    open_video();
    new_game();
    for(;;) {
        step_level(buttons());
        draw_level();
        animate_level();
    }
}
