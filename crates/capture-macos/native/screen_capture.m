#import <Foundation/Foundation.h>
#import <ScreenCaptureKit/ScreenCaptureKit.h>
#import <CoreMedia/CoreMedia.h>
#import <CoreVideo/CoreVideo.h>
#import "screen_capture.h"
#include <math.h>
#include <time.h>

// All stream state belongs to one serial queue. Rust only receives owned copies.
@interface VPPPacket : NSObject
@property uint32_t type, a, b, c;
@property VPPTime timing;
@property(nonatomic, strong) NSData *data;
@end
@implementation VPPPacket
@end

// SCK presentation timestamps use the CoreMedia host clock. Bracket the system
// clock read and map against its midpoint; reject clock reads spanning over 1 ms.
static VPPTime map_capture_time(uint64_t timestamp, CMTime before, CMTime after,
                                struct timespec realtime) {
    VPPTime result = {.timestamp_micros = timestamp};
    before = CMTimeConvertScale(before, 1000000, kCMTimeRoundingMethod_RoundTowardZero);
    after = CMTimeConvertScale(after, 1000000, kCMTimeRoundingMethod_RoundTowardZero);
    if (!CMTIME_IS_NUMERIC(before) || !CMTIME_IS_NUMERIC(after) || before.epoch != 0 || after.epoch != 0 ||
        before.value < 0 || after.value < before.value || after.value - before.value > 1000 ||
        realtime.tv_sec < 0 || realtime.tv_nsec < 0 || realtime.tv_nsec >= 1000000000 ||
        (uint64_t)realtime.tv_sec > (UINT64_MAX - 999999) / 1000000) return result;
    uint64_t host = (uint64_t)before.value + (uint64_t)(after.value - before.value) / 2;
    uint64_t wall = (uint64_t)realtime.tv_sec * 1000000 + (uint64_t)realtime.tv_nsec / 1000;
    if (timestamp >= host) {
        uint64_t delta = timestamp - host;
        if (delta > UINT64_MAX - wall) return result;
        result.capture_time_unix_micros = wall + delta;
    } else {
        uint64_t delta = host - timestamp;
        if (delta > wall) return result;
        result.capture_time_unix_micros = wall - delta;
    }
    result.has_capture_time = true;
    return result;
}

static VPPTime capture_time(uint64_t timestamp) {
    CMTime before = CMClockGetTime(CMClockGetHostTimeClock());
    struct timespec realtime;
    int status = clock_gettime(CLOCK_REALTIME, &realtime);
    CMTime after = CMClockGetTime(CMClockGetHostTimeClock());
    if (status != 0) return (VPPTime){.timestamp_micros = timestamp};
    return map_capture_time(timestamp, before, after, realtime);
}

static void write_error(char *buffer, size_t size, NSString *message) {
    if (size) snprintf(buffer, size, "%s", message.UTF8String);
}

typedef struct {
    CGDirectDisplayID identifier;
    CGRect bounds;
} VPPDisplay;

static BOOL catalog_window(NSDictionary *window, CGRect *bounds) {
    NSNumber *identifier = window[(__bridge NSString *)kCGWindowNumber];
    NSNumber *owner = window[(__bridge NSString *)kCGWindowOwnerPID];
    NSNumber *layer = window[(__bridge NSString *)kCGWindowLayer];
    NSDictionary *rectangle = window[(__bridge NSString *)kCGWindowBounds];
    if (![identifier isKindOfClass:NSNumber.class] || identifier.longLongValue <= 0 ||
        identifier.unsignedLongLongValue > UINT32_MAX ||
        ![owner isKindOfClass:NSNumber.class] || owner.longLongValue <= 0 ||
        owner.unsignedLongLongValue > INT32_MAX ||
        ![layer isKindOfClass:NSNumber.class] || layer.integerValue != 0 ||
        ![rectangle isKindOfClass:NSDictionary.class] ||
        !CGRectMakeWithDictionaryRepresentation((__bridge CFDictionaryRef)rectangle, bounds)) return NO;
    return isfinite(bounds->origin.x) && isfinite(bounds->origin.y) &&
        isfinite(bounds->size.width) && isfinite(bounds->size.height) &&
        bounds->size.width >= 1 && bounds->size.height >= 1;
}

static NSString *catalog_string(NSDictionary *window, CFStringRef key) {
    id value = window[(__bridge NSString *)key];
    return [value isKindOfClass:NSString.class] ? value : @"";
}

// Metadata queries must not create an SCShareableContent client in a viewer process:
// two standalone processes at the same path can interrupt each other's SCK connection.
// Native IDs are resolved against fresh SCShareableContent only when capture starts.
static void emit_catalog(NSArray *windows, const VPPDisplay *displays, uint32_t count,
                         VPPSourceCallback callback, void *context) {
    BOOL audio = NO;
    if (@available(macOS 13.0, *)) audio = YES;
    NSMutableArray<NSDictionary *> *visible = [NSMutableArray new];
    for (id value in windows) {
        CGRect bounds;
        if (![value isKindOfClass:NSDictionary.class] || !catalog_window(value, &bounds)) continue;
        NSDictionary *window = value;
        [visible addObject:window];
        NSString *app = catalog_string(window, kCGWindowOwnerName);
        NSString *title = catalog_string(window, kCGWindowName);
        NSString *label = title.length ? title : (app.length ? app : @"Untitled window");
        NSString *identifier = [NSString stringWithFormat:@"macos-window-%u",
            [window[(__bridge NSString *)kCGWindowNumber] unsignedIntValue]];
        callback(context, 0, identifier.UTF8String, label.UTF8String, app.UTF8String, audio);
    }
    for (uint32_t i = 0; i < count; i++) {
        NSString *identifier = [NSString stringWithFormat:@"macos-display-%u", displays[i].identifier];
        NSString *label = [NSString stringWithFormat:@"Display %u", displays[i].identifier];
        callback(context, 2, identifier.UTF8String, label.UTF8String, "", audio);
        NSMutableSet<NSNumber *> *owners = [NSMutableSet new];
        for (NSDictionary *window in visible) {
            CGRect bounds;
            if (!catalog_window(window, &bounds) || !CGRectIntersectsRect(bounds, displays[i].bounds)) continue;
            NSNumber *owner = window[(__bridge NSString *)kCGWindowOwnerPID];
            if ([owners containsObject:owner]) continue;
            [owners addObject:owner];
            NSString *app = catalog_string(window, kCGWindowOwnerName);
            identifier = [NSString stringWithFormat:@"macos-application-%d-%u", owner.intValue, displays[i].identifier];
            label = [NSString stringWithFormat:@"All windows on display %u", displays[i].identifier];
            callback(context, 1, identifier.UTF8String, label.UTF8String, app.UTF8String,
                     audio && owner.intValue != NSProcessInfo.processInfo.processIdentifier);
        }
    }
}

int vpp_sck_catalog(VPPSourceCallback callback, void *context, char *error, size_t size) {
    @autoreleasepool {
        // Passive refresh must never open a permission dialog, even though some CG metadata
        // is available without authorization. Preserve the capture permission contract.
        if (!CGPreflightScreenCaptureAccess()) {
            write_error(error, size, @"Screen Recording permission is required");
            return 1;
        }
        NSArray *windows = CFBridgingRelease(CGWindowListCopyWindowInfo(
            kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements, kCGNullWindowID));
        if (!windows) {
            write_error(error, size, @"CoreGraphics window catalog unavailable");
            return 1;
        }
        uint32_t capacity = 0, count = 0;
        if (CGGetActiveDisplayList(0, NULL, &capacity) != kCGErrorSuccess || !capacity) {
            write_error(error, size, @"CoreGraphics active display list unavailable");
            return 1;
        }
        CGDirectDisplayID *identifiers = calloc(capacity, sizeof(*identifiers));
        VPPDisplay *displays = calloc(capacity, sizeof(*displays));
        if (!identifiers || !displays) {
            free(identifiers); free(displays);
            write_error(error, size, @"Cannot allocate active display catalog");
            return 1;
        }
        CGError result = CGGetActiveDisplayList(capacity, identifiers, &count);
        if (result != kCGErrorSuccess || !count || count > capacity) {
            free(identifiers); free(displays);
            write_error(error, size, @"CoreGraphics active display query failed");
            return 1;
        }
        for (uint32_t i = 0; i < count; i++)
            displays[i] = (VPPDisplay){identifiers[i], CGDisplayBounds(identifiers[i])};
        emit_catalog(windows, displays, count, callback, context);
        free(identifiers); free(displays);
        return 0;
    }
}

@interface VPPCapture : NSObject <SCStreamOutput, SCStreamDelegate>
@property(nonatomic, strong) dispatch_queue_t queue;
@property(nonatomic, strong) SCStream *stream;
@property(nonatomic, strong) SCStream *audioStream;
@property NSUInteger pendingStarts;
@property(nonatomic, strong) NSMutableArray<VPPPacket *> *packets;
@property BOOL active, running;
@end

@implementation VPPCapture
- (void)enqueue:(uint32_t)type data:(NSData *)data a:(uint32_t)a b:(uint32_t)b
               c:(uint32_t)c timing:(VPPTime)timing {
    // Keep the newest video frame and at most 32 audio buffers. Control events survive backpressure.
    NSUInteger count = 0;
    for (NSInteger i = (NSInteger)self.packets.count - 1; i >= 0; --i) {
        if (self.packets[i].type != type) continue;
        if (type == 1 || (type == 2 && ++count >= 32)) [self.packets removeObjectAtIndex:(NSUInteger)i];
    }
    VPPPacket *packet = [VPPPacket new];
    packet.type = type; packet.data = data; packet.a = a; packet.b = b; packet.c = c;
    packet.timing = timing;
    [self.packets addObject:packet];
}
- (void)fail:(NSString *)message {
    if (!self.active) return;
    self.active = NO;
    self.running = NO;
    [self.packets removeAllObjects];
    [self enqueue:3 data:[message dataUsingEncoding:NSUTF8StringEncoding] a:0 b:0 c:0 timing:(VPPTime){0}];
    [self.stream stopCaptureWithCompletionHandler:nil];
    [self.audioStream stopCaptureWithCompletionHandler:nil];
}
- (void)startStream:(SCStream *)stream {
    [stream startCaptureWithCompletionHandler:^(NSError *failure) {
        dispatch_async(self.queue, ^{
            // Stop can win the race with either asynchronous start. Keep the
            // actual stream alive until its completion can stop it in that case.
            if (!self.active) { [stream stopCaptureWithCompletionHandler:nil]; return; }
            if (failure) { [self fail:failure.localizedDescription]; return; }
            self.pendingStarts -= 1;
            if (self.pendingStarts != 0) return;
            self.running = YES;
            VPPPacket *started = [VPPPacket new];
            started.type = 0; started.data = [NSData data];
            [self.packets insertObject:started atIndex:0];
        });
    }];
}
- (void)stream:(SCStream *)stream didStopWithError:(NSError *)error {
    (void)stream;
    dispatch_async(self.queue, ^{ [self fail:error.localizedDescription]; });
}
- (void)stream:(SCStream *)stream didOutputSampleBuffer:(CMSampleBufferRef)sample
               ofType:(SCStreamOutputType)type {
    if (!self.active) return;
    if (type == SCStreamOutputTypeScreen && stream != self.stream) return;
    if (@available(macOS 13.0, *)) {
        if (type == SCStreamOutputTypeAudio && stream != (self.audioStream ?: self.stream)) return;
    }
    [self consumeSampleBuffer:sample ofType:type];
}
- (void)consumeSampleBuffer:(CMSampleBufferRef)sample ofType:(SCStreamOutputType)type {
    @autoreleasepool {
        if (!self.active || !CMSampleBufferIsValid(sample) || !CMSampleBufferDataIsReady(sample)) return;
        CMTime time = CMSampleBufferGetPresentationTimeStamp(sample);
        if (!CMTIME_IS_NUMERIC(time) || time.value < 0) return;
        CMTime micros = CMTimeConvertScale(time, 1000000, kCMTimeRoundingMethod_RoundTowardZero);
        if (!CMTIME_IS_NUMERIC(micros) || micros.value < 0) return;
        uint64_t timestamp = (uint64_t)micros.value;
        VPPTime timing = time.epoch == 0 ? capture_time(timestamp) : (VPPTime){.timestamp_micros = timestamp};
        if (type == SCStreamOutputTypeScreen) {
            NSArray *attachments = (__bridge NSArray *)CMSampleBufferGetSampleAttachmentsArray(sample, false);
            NSNumber *status = [attachments.firstObject objectForKey:SCStreamFrameInfoStatus];
            if (!status || status.integerValue != SCFrameStatusComplete) return;
            CVPixelBufferRef image = CMSampleBufferGetImageBuffer(sample);
            if (!image || CVPixelBufferGetPixelFormatType(image) != kCVPixelFormatType_32BGRA) return;
            if (CVPixelBufferLockBaseAddress(image, kCVPixelBufferLock_ReadOnly) != kCVReturnSuccess) return;
            size_t width = CVPixelBufferGetWidth(image), height = CVPixelBufferGetHeight(image);
            size_t stride = CVPixelBufferGetBytesPerRow(image);
            const uint8_t *base = CVPixelBufferGetBaseAddress(image);
            if (base && width && height && width <= 4096 && height <= 4096 && stride >= width * 4) {
                NSMutableData *packed = [NSMutableData dataWithLength:width * height * 4];
                for (size_t row = 0; row < height; ++row)
                    memcpy((uint8_t *)packed.mutableBytes + row * width * 4, base + row * stride, width * 4);
                [self enqueue:1 data:packed a:(uint32_t)width b:(uint32_t)height c:0 timing:timing];
            }
            CVPixelBufferUnlockBaseAddress(image, kCVPixelBufferLock_ReadOnly);
        } else {
            if (@available(macOS 13.0, *)) {
                if (type != SCStreamOutputTypeAudio) return;
                CMAudioFormatDescriptionRef description = CMSampleBufferGetFormatDescription(sample);
                const AudioStreamBasicDescription *format = description ? CMAudioFormatDescriptionGetStreamBasicDescription(description) : NULL;
                if (!format || format->mFormatID != kAudioFormatLinearPCM || format->mBitsPerChannel != 32 ||
                    !(format->mFormatFlags & kAudioFormatFlagIsFloat) ||
                    (format->mFormatFlags & kAudioFormatFlagIsBigEndian) || format->mChannelsPerFrame < 1 ||
                    format->mChannelsPerFrame > 2 || format->mSampleRate != 48000) {
                    [self fail:@"ScreenCaptureKit returned an unsupported PCM audio format"];
                    return;
                }
                CMItemCount frames = CMSampleBufferGetNumSamples(sample);
                if (frames <= 0 || frames > 48000) return;
                size_t listSize = 0;
                OSStatus result = CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(sample, &listSize,
                    NULL, 0, NULL, NULL, kCMSampleBufferFlag_AudioBufferList_Assure16ByteAlignment, NULL);
                if (result != noErr || listSize < sizeof(AudioBufferList)) return;
                AudioBufferList *list = malloc(listSize);
                if (!list) return;
                CMBlockBufferRef block = NULL;
                result = CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(sample, NULL, list, listSize,
                    NULL, NULL, kCMSampleBufferFlag_AudioBufferList_Assure16ByteAlignment, &block);
                uint32_t channels = format->mChannelsPerFrame;
                BOOL planar = (format->mFormatFlags & kAudioFormatFlagIsNonInterleaved) != 0;
                BOOL valid = result == noErr && list->mNumberBuffers == (planar ? channels : 1);
                if (valid) {
                    for (uint32_t i = 0; i < list->mNumberBuffers; ++i) {
                        const AudioBuffer *buffer = &list->mBuffers[i];
                        uint32_t expectedChannels = planar ? 1 : channels;
                        if (!buffer->mData || buffer->mNumberChannels != expectedChannels ||
                            buffer->mDataByteSize < (size_t)frames * expectedChannels * sizeof(float)) valid = NO;
                    }
                }
                if (valid) {
                    NSMutableData *pcm = [NSMutableData dataWithLength:(size_t)frames * channels * sizeof(float)];
                    float *destination = pcm.mutableBytes;
                    for (CMItemCount frame = 0; frame < frames; ++frame)
                        for (uint32_t channel = 0; channel < channels; ++channel) {
                            const float *source = list->mBuffers[planar ? channel : 0].mData;
                            destination[frame * channels + channel] = source[planar ? frame : frame * channels + channel];
                        }
                    [self enqueue:2 data:pcm a:48000 b:channels c:(uint32_t)frames timing:timing];
                }
                if (block) CFRelease(block);
                free(list);
            }
        }
    }
}
@end

static SCContentFilter *application_filter(SCShareableContent *content, uint32_t pid, uint32_t displayID) {
    for (SCDisplay *display in content.displays) {
        if (display.displayID != displayID) continue;
        for (SCRunningApplication *app in content.applications) {
            if ((uint32_t)app.processID == pid)
                return [[SCContentFilter alloc] initWithDisplay:display includingApplications:@[app] exceptingWindows:@[]];
        }
    }
    return nil;
}

void *vpp_sck_start(uint32_t kind, uint32_t identifier, uint32_t displayID,
                    bool audio, bool separateAudio, uint32_t audioPID, uint32_t audioDisplayID,
                    uint32_t fps, uint32_t width, uint32_t height) {
    @autoreleasepool {
        VPPCapture *capture = [VPPCapture new];
        capture.queue = dispatch_queue_create("dev.videop2p.capture", DISPATCH_QUEUE_SERIAL);
        capture.packets = [NSMutableArray new];
        capture.active = YES;
        [SCShareableContent getShareableContentExcludingDesktopWindows:YES onScreenWindowsOnly:YES
            completionHandler:^(SCShareableContent *content, NSError *error) {
                dispatch_async(capture.queue, ^{
                    if (!capture.active) return;
                    if (!content || error) { [capture fail:error.localizedDescription ?: @"Shareable content unavailable"]; return; }
                    SCContentFilter *filter = nil;
                    CGSize sourceSize = CGSizeZero;
                    if (kind == 0) {
                        // Standalone callers may not have initialized CoreGraphics through AppKit.
                        // The window filter queries WindowServer display geometry internally; establish
                        // that connection with a public display query before constructing the filter.
                        if (CGMainDisplayID() == kCGNullDirectDisplay) {
                            [capture fail:@"Window capture requires an available desktop display"]; return;
                        }
                        for (SCWindow *window in content.windows) {
                            if (window.windowID != identifier) continue;
                            filter = [[SCContentFilter alloc] initWithDesktopIndependentWindow:window];
                            sourceSize = window.frame.size;
                            break;
                        }
                    } else {
                        for (SCDisplay *display in content.displays) {
                            if (display.displayID != (kind == 2 ? identifier : displayID)) continue;
                            sourceSize = display.frame.size;
                            if (kind == 2) filter = [[SCContentFilter alloc] initWithDisplay:display excludingWindows:@[]];
                            else filter = application_filter(content, identifier, displayID);
                            break;
                        }
                    }
                    if (!filter || sourceSize.width <= 0 || sourceSize.height <= 0) {
                        [capture fail:@"Selected ScreenCaptureKit source is no longer available"]; return;
                    }
                    SCStreamConfiguration *config = [SCStreamConfiguration new];
                    double scale = fmin((double)width / sourceSize.width, (double)height / sourceSize.height);
                    config.width = MAX(1, (size_t)floor(sourceSize.width * scale));
                    config.height = MAX(1, (size_t)floor(sourceSize.height * scale));
                    config.minimumFrameInterval = CMTimeMake(1, (int32_t)fps);
                    config.pixelFormat = kCVPixelFormatType_32BGRA;
                    config.queueDepth = 3;
                    config.showsCursor = YES;
                    if (@available(macOS 13.0, *)) {
                        config.capturesAudio = audio && !separateAudio;
                        config.sampleRate = 48000;
                        config.channelCount = 2;
                        config.excludesCurrentProcessAudio = YES;
                    }
                    capture.stream = [[SCStream alloc] initWithFilter:filter configuration:config delegate:capture];
                    NSError *outputError = nil;
                    if (![capture.stream addStreamOutput:capture type:SCStreamOutputTypeScreen
                            sampleHandlerQueue:capture.queue error:&outputError]) {
                        [capture fail:outputError.localizedDescription ?: @"Cannot attach video output"]; return;
                    }
                    if (@available(macOS 13.0, *)) {
                        if (audio && separateAudio) {
                            SCContentFilter *audioFilter = application_filter(content, audioPID, audioDisplayID);
                            if (!audioFilter) {
                                [capture fail:@"Audio application unavailable. Refresh and choose another source."];
                                return;
                            }
                            SCStreamConfiguration *sound = [SCStreamConfiguration new];
                            sound.capturesAudio = YES;
                            sound.excludesCurrentProcessAudio = YES;
                            sound.sampleRate = 48000;
                            sound.channelCount = 2;
                            // Only the primary stream has a video output.
                            capture.audioStream = [[SCStream alloc] initWithFilter:audioFilter configuration:sound delegate:capture];
                            if (!capture.audioStream) {
                                [capture fail:@"Cannot create application audio stream"]; return;
                            }
                        }
                        SCStream *audioSource = capture.audioStream ?: capture.stream;
                        if (audio && ![audioSource addStreamOutput:capture type:SCStreamOutputTypeAudio
                                sampleHandlerQueue:capture.queue error:&outputError]) {
                            [capture fail:outputError.localizedDescription ?: @"Cannot attach audio output"]; return;
                        }
                    } else if (audio) {
                        [capture fail:@"Capturing audio requires macOS 13 or later"]; return;
                    }
                    capture.pendingStarts = capture.audioStream ? 2 : 1;
                    [capture startStream:capture.stream];
                    if (capture.audioStream) [capture startStream:capture.audioStream];
                });
            }];
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 8 * NSEC_PER_SEC), capture.queue, ^{
            if (capture.active && !capture.running) [capture fail:@"ScreenCaptureKit startup timed out"];
        });
        return (__bridge_retained void *)capture;
    }
}

void vpp_sck_poll(void *handle, VPPEventCallback callback, void *context) {
    @autoreleasepool {
        VPPCapture *capture = (__bridge VPPCapture *)handle;
        __block NSArray<VPPPacket *> *packets;
        dispatch_sync(capture.queue, ^{
            if (!capture.running && capture.active) {
                packets = @[];
            } else {
                packets = [capture.packets copy];
                [capture.packets removeAllObjects];
            }
        });
        for (VPPPacket *packet in packets)
            callback(context, packet.type, packet.data.bytes, packet.data.length,
                packet.a, packet.b, packet.c, packet.timing);
    }
}

void vpp_sck_destroy(void *handle) {
    @autoreleasepool {
        VPPCapture *capture = (__bridge_transfer VPPCapture *)handle;
        dispatch_sync(capture.queue, ^{
            capture.active = NO;
            capture.running = NO;
            [capture.packets removeAllObjects];
            NSError *error = nil;
            [capture.stream removeStreamOutput:capture type:SCStreamOutputTypeScreen error:&error];
            if (@available(macOS 13.0, *))
                [(capture.audioStream ?: capture.stream) removeStreamOutput:capture type:SCStreamOutputTypeAudio error:&error];
            [capture.audioStream stopCaptureWithCompletionHandler:nil];
            capture.audioStream = nil;
            [capture.stream stopCaptureWithCompletionHandler:nil];
            capture.stream = nil;
        });
    }
}
