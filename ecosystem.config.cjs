// pm2 start ecosystem.config.cjs
module.exports = {
  apps: [
    {
      name: 'fusebox',
      cwd: __dirname + '/server',
      script: 'src/index.js',
      exec_mode: 'fork',
      instances: 1,
      autorestart: true,
      max_memory_restart: '250M',
      env: {
        NODE_ENV: 'production',
        PORT: '4010',
      },
      out_file: __dirname + '/logs/fusebox.out.log',
      error_file: __dirname + '/logs/fusebox.err.log',
      merge_logs: true,
      time: true,
    },
  ],
};
