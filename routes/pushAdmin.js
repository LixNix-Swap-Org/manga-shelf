// Admin push test (System → Push-Mitteilungen), only for testing and to be removed later: see services/pushAdmin.js
// for what to delete. GET /push/admin lists the setup, POST /push/admin/test sends a test to one or every browser,
// POST /push/admin/preview sends today's reminder of the admin's own browsers as a preview.
const express = require('express');
const { db, createCtx } = require('../db');
const { requireAdmin } = require('../middleware/auth');
const { createRateLimiter } = require('../middleware/rateLimit');
const { badRequest, notFound } = require('../utils/httpError');
const { config } = require('../utils/config');
const pushAdmin = require('../services/pushAdmin');

const router = express.Router();

const limiter = createRateLimiter({
    windowMs: 10 * 60 * 1000,
    max: 10,
    keyFn: (req) => 'push-admin:' + req.user?.id,
    message: 'Zu viele Test-Mitteilungen. Bitte später erneut versuchen.'
});

const timeZone = () => config.appTimeZone || config.backupTimeZone || 'Europe/Berlin';

router.get('/push/admin', requireAdmin, (req, res) => {
    res.json(pushAdmin.overview(db, { timeZone: timeZone(), userId: req.user.id }));
});

router.post('/push/admin/test', requireAdmin, limiter, async (req, res) => {
    const raw = req.body?.id;
    if (raw !== undefined && raw !== null && !(Number.isInteger(raw) && raw > 0)) throw badRequest('Ungültiger Browser', 'PUSH_ID');
    const answer = await pushAdmin.sendTest(db, { id: raw || null, adminName: req.user.username });
    if (!answer) throw notFound('Push-Abo');
    res.json(answer);
});

router.post('/push/admin/preview', requireAdmin, limiter, async (req, res) => {
    const ctx = createCtx({ user: { id: req.user.id, username: req.user.username, role: req.user.role } });
    res.json(await pushAdmin.sendPreview(db, ctx, { userId: req.user.id, timeZone: timeZone() }));
});

module.exports = router;
