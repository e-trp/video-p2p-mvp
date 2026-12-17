// Launch and supervise one new Tauri instance without looking up other apps by name or PID.
#import <Cocoa/Cocoa.h>
#include <unistd.h>

int main(int argc, const char **argv) {
    @autoreleasepool {
        if (argc != 4) {
            fprintf(stderr, "usage: launch-qa-client BUNDLE PID_FILE CANCEL_FILE\n");
            return 2;
        }
        pid_t parent = getppid();
        NSString *pidFile = @(argv[2]);
        NSString *cancelFile = @(argv[3]);
        NSURL *bundle = [NSURL fileURLWithPath:@(argv[1]) isDirectory:YES];
        NSWorkspaceOpenConfiguration *config = [NSWorkspaceOpenConfiguration configuration];
        config.createsNewApplicationInstance = YES;
        config.addsToRecentItems = NO;
        config.activates = YES;
        NSMutableDictionary *environment = [NSMutableDictionary dictionary];
        [NSProcessInfo.processInfo.environment enumerateKeysAndObjectsUsingBlock:
            ^(NSString *key, NSString *value, BOOL *stop) {
                (void)stop;
                if ([key hasPrefix:@"VIDEO_P2P_GUI_QA_"] || [key isEqual:@"VIDEO_P2P_MVP_CONFIG_DIR"]) {
                    environment[key] = value;
                }
            }];
        config.environment = environment;
        [NSWorkspace.sharedWorkspace openApplicationAtURL:bundle configuration:config
            completionHandler:^(NSRunningApplication *app, NSError *error) {
                dispatch_async(dispatch_get_main_queue(), ^{
                    if (!app) {
                        NSLog(@"LaunchServices failed: %@", error);
                        exit(1);
                    }
                    NSString *pid = [NSString stringWithFormat:@"%d", app.processIdentifier];
                    NSError *failure = nil;
                    BOOL recorded = [pid writeToFile:pidFile atomically:YES
                                            encoding:NSUTF8StringEncoding error:&failure];
                    if (!recorded) NSLog(@"Cannot record client identity: %@", failure);
                    [app activateWithOptions:0];
                    __block BOOL cancelled = NO;
                    [NSTimer scheduledTimerWithTimeInterval:0.1 repeats:YES block:^(NSTimer *timer) {
                        (void)timer;
                        if (app.terminated) exit(cancelled ? 1 : 0);
                        if (!cancelled && (!recorded || getppid() != parent ||
                            [NSFileManager.defaultManager fileExistsAtPath:cancelFile])) {
                            cancelled = YES;
                            [app terminate];
                            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 2 * NSEC_PER_SEC),
                                           dispatch_get_main_queue(), ^{
                                if (!app.terminated) [app forceTerminate];
                            });
                        }
                    }];
                });
            }];
        [NSRunLoop.mainRunLoop run];
        return 1;
    }
}
