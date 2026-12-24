#include "SMSlib.h"
SMS_EMBED_SEGA_ROM_HEADER(0, 0);
#define START_GAME void main(void)
#define BTN_LEFT PORT_A_KEY_LEFT
#define BTN_RIGHT PORT_A_KEY_RIGHT
#define BTN_JUMP PORT_A_KEY_1
#define BTN_DOWN PORT_A_KEY_DOWN
#define buttons() SMS_getKeysStatus()
#define open_video() do { SMS_init(); SMS_setSpriteMode(SPRITEMODE_NORMAL); SMS_useFirstHalfTilesforSprites(0); } while (0)
#define begin_draw() SMS_initSprites()
#define commit_draw() do { SMS_waitForVBlank(); SMS_copySpritestoSAT(); } while (0)
#define reveal() SMS_displayOn()
#define MODE4 1
static void background(unsigned char bank) {
    SMS_displayOff();
    SMS_mapROMBank(bank + 2);
    SMS_loadTiles((const void *)0x8000,0,BASE*32);
    SMS_mapROMBank(bank + 3);
    SMS_loadBGPalette((const void *)0xb600);
    SMS_loadSpritePalette((const void *)0xb610);
    SMS_loadTileMapArea(0,0,(const void *)0xb000,32,24);
}
static void tiles(unsigned char bank,unsigned int from,unsigned int slot,unsigned char count) {
    SMS_mapROMBank(bank+2);
    SMS_loadTiles((const void *)(0x8000u + (from<<5)), BASE+slot, ((unsigned int)count)<<5);
}
static void patch_map(unsigned char bank,unsigned char slot,unsigned char x,unsigned char y,unsigned char size) {
    SMS_mapROMBank(bank+2);
    SMS_loadTileMapArea(x,y,(const void *)(0xb400u+(((unsigned int)slot)<<5)),size,size);
}
static void line(int x,int y,unsigned char t,unsigned char width) {
    if (width==4) SMS_addFourAdjoiningSprites(x,y,t+48);
    else if(width==3) SMS_addThreeAdjoiningSprites(x,y,t+48);
    else if(width==2) SMS_addTwoAdjoiningSprites(x,y,t+48);
    else SMS_addSprite(x,y,t+48);
}
static void lightning(unsigned char on) {
    SMS_setBGPaletteColor(10,on?63:37);
}
