// the password marker of local profiles: no bcrypt hash, so no password ever matches it
export const LOCAL_PASSWORD_HASH = '!local-profile';
// i18n-ignore: SQL
const SERVER_ONLY_SETTINGS = "substr(key, 1, 14) = 'calendar_feed:' OR key IN ('revoked_sessions', 'jwt_secret', 'push_vapid', 'backup_copy_dir', 'backup_copy_status', 'backup_downloaded_at')";

const tableExists = (conn, name) => Boolean(conn.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));

// Strips server-only data from an imported database: password hashes become the local marker; API keys, the AniList list sync
// state, calendar feed tokens, shelf view links, the sign-ins, the second factor, revoked sessions and the signing secret go. `conn` needs prepare(). Returns the changed row count.
export function sanitizeImportedDatabase(conn) {
  const before = Number(Object.values(conn.prepare('PRAGMA secure_delete').get() || {})[0]) || 0;
  // freed and overwritten cells are zeroed, so the old values do not linger in the saved file
  conn.prepare('PRAGMA secure_delete = ON').run();
  try {
    let changed = conn.prepare('UPDATE users SET password_hash = ? WHERE password_hash IS NULL OR password_hash <> ?')
      .run(LOCAL_PASSWORD_HASH, LOCAL_PASSWORD_HASH).changes || 0;
    if (tableExists(conn, 'user_api_credentials')) changed += conn.prepare('DELETE FROM user_api_credentials').run().changes || 0;
    if (tableExists(conn, 'anime_sync')) changed += conn.prepare("DELETE FROM anime_sync WHERE service = 'anilist'").run().changes || 0;
    // calendar feed tokens: their own table since migration 50, app_settings keys before
    if (tableExists(conn, 'calendar_feeds')) changed += conn.prepare('DELETE FROM calendar_feeds').run().changes || 0;
    // browser push subscriptions (migration 60) only reach a server
    if (tableExists(conn, 'push_announced')) changed += conn.prepare('DELETE FROM push_announced').run().changes || 0;
    if (tableExists(conn, 'push_subscriptions')) changed += conn.prepare('DELETE FROM push_subscriptions').run().changes || 0;
    // the sign-ins of the server's accounts (migration 70)
    if (tableExists(conn, 'user_sessions')) changed += conn.prepare('DELETE FROM user_sessions').run().changes || 0;
    // the second factor of the server's accounts (migration 74): the device has no sign-in that could ask for it
    if (tableExists(conn, 'user_recovery_codes')) changed += conn.prepare('DELETE FROM user_recovery_codes').run().changes || 0;
    if (tableExists(conn, 'user_totp')) changed += conn.prepare('DELETE FROM user_totp').run().changes || 0;
    // view links of shelves (migration 64): their token is sealed with the server's secret and only a server serves them
    if (tableExists(conn, 'shelf_share_links')) changed += conn.prepare('DELETE FROM shelf_share_links').run().changes || 0;
    changed += conn.prepare(`DELETE FROM app_settings WHERE ${SERVER_ONLY_SETTINGS}`).run().changes || 0;
    return changed;
  } finally {
    conn.prepare(`PRAGMA secure_delete = ${before}`).run();
  }
}
