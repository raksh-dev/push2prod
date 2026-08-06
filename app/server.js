const express = require('express');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.static(path.join(__dirname, 'public')));

// Health endpoint used by tests and Docker HEALTHCHECK
app.get('/health', (req, res) => {
  res.status(200).json({ status: 'UP', timestamp: new Date().toISOString() });
});

// Simple API endpoint
app.get('/api/info', (req, res) => {
  res.json({
    app: 'jenkins-docker-cicd-demo',
    version: process.env.APP_VERSION || '1.0.0',
    build: process.env.BUILD_NUMBER || 'local',
  });
});

// Only start the server when run directly (not when imported by tests)
if (require.main === module) {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Web app listening on http://0.0.0.0:${PORT}`);
  });
}

module.exports = app;
