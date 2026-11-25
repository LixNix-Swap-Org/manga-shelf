// Test helper without server state: an account joins a shelf through an invitation (migration 64).
/**
 * Puts an account into a shelf the way the app does since migration 64: `owner` invites (POST /shelves/:id/members with
 * `body`), then `member` (the invited account's client) accepts. Returns the invitation's answer with the members after
 * accepting, so `status` stays 201 on success; any other answer (400, 403, 404, 409) comes back unchanged.
 */
async function joinShelf(owner, member, shelfId, body) {
    const res = await owner('POST', `/shelves/${shelfId}/members`, body);
    if (res.status !== 201) return res;
    const invite = (await member('GET', '/shelves/invites')).body.invites.find(i => i.shelf_id === Number(shelfId));
    if (!invite) throw new Error(`joinShelf: no invitation into shelf ${shelfId} for this client`);
    const accepted = await member('POST', `/shelves/invites/${invite.id}/accept`);
    if (accepted.status !== 200) throw new Error(`joinShelf: accepting failed (${accepted.status}) ${JSON.stringify(accepted.body)}`);
    const detail = await owner('GET', `/shelves/${shelfId}`);
    return { status: 201, body: { ...res.body, members: detail.body?.members } };
}

module.exports = { joinShelf };
