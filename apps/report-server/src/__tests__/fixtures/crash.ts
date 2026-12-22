// Run as a child process by errorReportingServer.test.ts: crashes the way the server would.
import '../../instrument';

if (process.argv[2] === 'rejection') {
  void Promise.reject(new Error('crash for "Jane Voterly"'));
} else {
  setTimeout(() => {
    throw new Error('crash for "Jane Voterly"');
  }, 0);
}
// Would keep the process alive if the exception didn't end it.
setInterval(() => {}, 1000);
