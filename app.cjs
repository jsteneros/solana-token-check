// Startup file for cPanel (Phusion Passenger), which loads apps with require() and so can't start server.js itself.
import("./server.js")
  .then(({ start }) => start())
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
