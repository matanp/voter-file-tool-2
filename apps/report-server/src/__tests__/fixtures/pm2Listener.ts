// Preloaded by errorReportingServer.test.ts to imitate PM2, which adds an unhandledRejection
// listener to the processes it runs. With a listener, Node no longer raises the rejection.
process.on('unhandledRejection', () => {});
