#define START_GAME int main(void)
#define BTN_LEFT KEY_LEFT
#define BTN_RIGHT KEY_RIGHT
#define BTN_JUMP KEY_B
#define BTN_DOWN KEY_DOWN
#define buttons() padsCurrent(0)
#define begin_draw() (cursor_oam=0)
#define reveal() setScreenOn()
static u16 cursor_oam;
static u16 last_oam;
static u8 *current_art;
static u8 art_number;
static void open_video(void) {
    u16 i;
    consoleInit();
    oamInit();
    /* oamInit sets X bit 8 for all objects. The course uses only small
       sprites at X=0..255 and hides unused entries at Y=240. */
    for(i=512;i<544;++i) oamMemory[i]=0;
    oamInitGfxAttr(0x6000,OBJ_SIZE8_L16);
    setMode(BG_MODE1,0);
    bgSetMapPtr(0,0,SC_32x32);
    bgSetGfxPtr(0,0x1000);
    bgSetDisable(1);
    bgSetDisable(2);
    bgSetEnable(0);
    bgSetScroll(0,0,0);
    last_oam=0;
}
static void background(u8 bank) {
    u8 *p;
    setScreenOff();
    p=find_page(bank);
    dmaCopyVram(p,0x1000,12288);
    p=find_page(bank+1);
    dmaCopyVram(p,0x2800,12288);
    dmaCopyVram(p+12288,64,1536);
    dmaCopyCGram(p+13824,0,256);
    dmaCopyCGram(p+13856,128,32);
    art_number=bank+2;
    current_art=find_page(art_number);
}
static void tiles(u8 bank,u16 from,u16 slot,u8 count) {
    u8 *p;
    u16 dest;
    if(bank==art_number) p=current_art;
    else p=find_page(bank);
    if(slot>=64) dest=0x6000+((slot-64)<<4);
    else dest=0x4000+(slot<<4);
    dmaCopyVram(p+(from<<5),dest,((u16)count)<<5);
}
static void patch_map(u8 bank,u8 slot,u8 x,u8 y,u8 size) {
    u8 i;
    u8 *p;
    u16 dest;
    p=current_art+((416+slot)<<5);
    dest=64+y*32+x;
    for(i=0;i<size;++i) {
        dmaCopyVram(p,dest,size*2);
        dest+=32;
        p+=size*2;
    }
}
static void line(int x,int y,u8 t,u8 width) {
    while(width) {
        oamMemory[cursor_oam]=x;
        oamMemory[cursor_oam+1]=y+16;
        oamMemory[cursor_oam+2]=t-64;
        oamMemory[cursor_oam+3]=48;
        cursor_oam+=4;
        x+=8;
        ++t;
        --width;
    }
}
static void commit_draw(void) {
    while (last_oam>cursor_oam) {
        last_oam-=4;
        oamMemory[last_oam+1]=240;
    }
    last_oam=cursor_oam;
    WaitForVBlank();
}
static void lightning(u8 on) {
    if(on) { setPaletteColor(10,32767); }
    else { setPaletteColor(10,21834); }
}
