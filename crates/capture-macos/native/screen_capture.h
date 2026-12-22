#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

// Callbacks run synchronously during catalog/poll. No Rust pointer is retained.
typedef struct {
    uint64_t timestamp_micros;
    uint64_t capture_time_unix_micros;
    bool has_capture_time;
} VPPTime;
typedef void (*VPPSourceCallback)(void *, uint32_t, const char *, const char *, const char *, bool);
typedef void (*VPPEventCallback)(void *, uint32_t, const uint8_t *, size_t,
                                 uint32_t, uint32_t, uint32_t, VPPTime);
int vpp_sck_catalog(VPPSourceCallback, void *, char *, size_t);
void *vpp_sck_start(uint32_t kind, uint32_t identifier, uint32_t display,
                    bool audio, bool separateAudio, uint32_t audioPID, uint32_t audioDisplayID,
                    uint32_t fps, uint32_t width, uint32_t height);
void vpp_sck_poll(void *, VPPEventCallback, void *);
void vpp_sck_destroy(void *);
