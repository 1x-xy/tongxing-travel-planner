'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app } = require('electron');
const { LocalDatabase } = require('../db');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tongxing-db-'));
app.setPath('userData', dir);

app.whenReady().then(async () => {
  const db1 = new LocalDatabase();
  await db1.open();
  const state = {
    rooms: {
      ABC123: {
        code: 'ABC123', ownerId: 'm1', status: 'open',
        members: [{ id: 'm1', name: '小林', form: { origin: '春熙路' }, submittedAt: Date.now() }],
        plans: [{ id: 'ABC123:v1', version: 1, data: { stops: [] }, createdAt: Date.now() }]
      }
    },
    solo: { form: null, plans: [] }
  };
  db1.setState(JSON.stringify(state));
  db1.setSetting('ai.baseUrl', 'https://api.example.com/v1');
  db1.logAI({ id: 'run1', createdAt: Date.now(), model: 'test', status: 'ok', request: {}, response: '{}' });
  db1.close();

  const db2 = new LocalDatabase();
  await db2.open();
  const stats = db2.stats();
  const restored = db2.getState();
  const base = db2.getSetting('ai.baseUrl');
  const pass = stats.rooms === 1 && stats.members === 1 && stats.plans === 1 &&
    stats.aiRuns === 1 && restored.includes('ABC123') && base === 'https://api.example.com/v1';
  console.log(JSON.stringify({ pass, stats, file: stats.file }, null, 2));
  db2.close();
  app.exit(pass ? 0 : 1);
});
