// pm2 process list for the live site (on the server: /root/pitch-coach/).
// The deploy script runs `pm2 startOrReload ecosystem.config.js`, which starts any
// missing program and reloads the rest. Change a daily limit here, then redeploy.
module.exports = {
  apps: [
    {
      name: 'pitch-coach', // deck reviews: /pitch-coach/critique.php
      script: 'critique-server.js',
      cwd: '/root/pitch-coach',
      env: { PORT: '3200', CRITIQUE_PER_PERSON_DAILY: '5', CRITIQUE_DAILY_TOTAL: '100' },
    },
    {
      name: 'pitch-coach-coach', // Coach tab: /pitch-coach/coach.php
      script: 'coach-server.js',
      cwd: '/root/pitch-coach',
      env: { COACH_PORT: '3201', COACH_PER_PERSON_DAILY: '60', COACH_DAILY_TOTAL: '600' },
    },
  ],
};
