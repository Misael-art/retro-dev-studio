#include <genesis.h>
#include "resources.h"
#define START_GAME int main(void)
#define BTN_LEFT BUTTON_LEFT
#define BTN_RIGHT BUTTON_RIGHT
#define BTN_JUMP BUTTON_B
#define BTN_DOWN BUTTON_DOWN
#define buttons() JOY_readJoypad(JOY_1)
#define open_video() do { VDP_setScreenWidth256(); VDP_setPlaneSize(32,32,TRUE); } while(0)
#define begin_draw() (objects_used=0)
#define reveal() VDP_setEnable(TRUE)
#define page(b) (ipes_data+((u32)(b)<<14))
static u16 objects_used;
static void background(u8 bank) {
    const u8 *p=page(bank+1);
    VDP_setEnable(FALSE);
    PAL_setColors(0,(const u16 *)(p+13824),32,DMA);
    VDP_loadTileData((const u32 *)page(bank),32,384,DMA);
    VDP_loadTileData((const u32 *)p,416,384,DMA);
    VDP_setTileMapDataRect(BG_A,(const u16 *)(p+12288),0,2,32,24,32,DMA);
}
static void tiles(u8 bank,u16 from,u16 slot,u8 count) {
    VDP_loadTileData((const u32 *)(page(bank)+(from<<5)),32+BASE+slot,count,DMA);
}
static void patch_map(u8 bank,u8 slot,u8 x,u8 y,u8 size) {
    const u16 *p=(const u16 *)(page(bank)+((416+slot)<<5));
    VDP_setTileMapDataRect(BG_A,p,x,y+2,size,size,size,DMA);
}
static void line(int x,int y,u8 t,u8 width) {
    VDP_setSpriteFull(objects_used,x,y+16,SPRITE_SIZE(width,1),TILE_ATTR_FULL(PAL1,1,0,0,32+BASE+t),objects_used+1);
    ++objects_used;
}
static void commit_draw(void) {
    SYS_doVBlankProcess();
    if(objects_used) {
        VDP_setSpriteLink(objects_used-1,0);
        VDP_updateSprites(objects_used,DMA);
    }
}
static void lightning(u8 on) { PAL_setColor(10,on?0xeee:0xa44); }
