//! Keep host negotiation running when the WebView is backgrounded or Auto Refresh is off.
use app_core::{SessionManager, SessionMode, SessionSnapshot};
use std::sync::{Arc, LockResult, Mutex, MutexGuard, mpsc};
use std::thread::{self, JoinHandle};
use std::time::Duration;

const SIGNALING_INTERVAL: Duration = Duration::from_millis(100);

pub(crate) struct DesktopSession {
    manager: Arc<Mutex<SessionManager>>,
    wake: Option<mpsc::SyncSender<()>>,
    worker: Option<JoinHandle<()>>,
}

impl DesktopSession {
    pub(crate) fn new() -> std::io::Result<Self> {
        let manager = Arc::new(Mutex::new(SessionManager::new()));
        let session = Arc::clone(&manager);
        let (wake, events) = mpsc::sync_channel(1);
        let worker = thread::Builder::new()
            .name("host-signaling".into())
            .spawn(move || {
                while events.recv().is_ok() {
                    loop {
                        // Retain no socket or peer here. Stop and role changes
                        // replace them under the same lock before the next poll.
                        let active = session
                            .lock()
                            .expect("session state poisoned")
                            .poll_host_signaling();
                        if !active {
                            break;
                        }
                        if let Err(mpsc::RecvTimeoutError::Disconnected) =
                            events.recv_timeout(SIGNALING_INTERVAL)
                        {
                            return;
                        }
                    }
                }
            })?;
        Ok(Self {
            manager,
            wake: Some(wake),
            worker: Some(worker),
        })
    }

    pub(crate) fn lock(&self) -> LockResult<MutexGuard<'_, SessionManager>> {
        self.manager.lock()
    }

    pub(crate) fn wake_host(&self, snapshot: &SessionSnapshot) {
        if snapshot.mode == SessionMode::Host
            && snapshot.signaling_connected
            && let Some(wake) = &self.wake
        {
            // One pending wake covers any number of host replacements.
            let _ = wake.try_send(());
        }
    }
}

impl Drop for DesktopSession {
    fn drop(&mut self) {
        drop(self.wake.take());
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}
