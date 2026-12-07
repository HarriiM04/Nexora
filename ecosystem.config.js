module.exports = {
  apps: [
    {
      name: "nexora",
      script: "node_modules/next/dist/bin/next",
      args: "start  -H 127.0.0.1",
      instances: "max", // one worker per CPU core (cluster mode)
      exec_mode: "cluster",
      autorestart: true,
      max_memory_restart: "500M",
      kill_timeout: 5000,
      env: {
        NODE_ENV: "development",
        PORT: 3000,
      },
      env_production: {
        NODE_ENV: "production",
        PORT: 3000,
	HOSTNAME: "127.0.0.1"
      },
      out_file: "./logs/out.log",
      error_file: "./logs/error.log",
      merge_logs: true,
      time: true,
    },
  ],
};
