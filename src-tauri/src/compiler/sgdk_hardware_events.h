/* Embedded by the SGDK emitter and the graph preview. */
#ifdef RDS_EVENT_HBLANK
static volatile u8 rds_hblank_seen;

static HINTERRUPT_CALLBACK rds_latch_hblank(void)
{
    rds_hblank_seen = 1;
}
#endif

static void rds_hardware_events_init(void)
{
#ifdef RDS_EVENT_HBLANK
    SYS_setHIntCallback(rds_latch_hblank);
    VDP_setHIntCounter(0);
    VDP_setHInterrupt(TRUE);
#endif
}

static void rds_finish_frame(void)
{
#ifdef RDS_EVENT_DMA
    const bool queued = DMA_getAutoFlush() && DMA_getQueueSize();
    const bool may_drop = DMA_getIgnoreOverCapacity() &&
        DMA_getMaxTransferSize() && DMA_getQueueTransferSize() > DMA_getMaxTransferSize();
#endif
    if (!SYS_doVBlankProcess()) return;
#ifdef RDS_EVENT_DMA
    /* The user VBlank handler may already have queued the next batch. */
    if (queued && !may_drop)
    {
        VDP_waitDMACompletion();
        retro_on_dma_done();
    }
#endif
#ifdef RDS_EVENT_HBLANK
    /* Keep graph actions out of the interrupt handler. One notification per frame. */
    if (rds_hblank_seen)
    {
        rds_hblank_seen = 0;
        retro_on_hblank();
    }
#endif
}
