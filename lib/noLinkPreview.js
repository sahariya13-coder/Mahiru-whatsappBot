/**
 * Link preview off (Msk 2026-12-15): WhatsApp-e link pathale link-er
 * lekha thakbe, kintu upore boro preview chobi/card ashbe na.
 * Baileys text message-e URL pelei nije link preview generate kore
 * (extendedTextMessage matchedText/thumbnail) — content-e
 * linkPreview: null dile oi generation bondho hoy (main.js-er koyek
 * notice-e age thekei ei pattern chilo). 716+ sendMessage call site
 * ek ek kore na dhore socket factory-tei wrap: main + sub-bot dutoi
 * gateSocketFactory diye socket banay, tai sob outgoing text/caption
 * path ek jaygay cover hoy. Link nije hubuhu thake, shudhu preview
 * card-ta jay na.
 */
function withoutLinkPreview(content) {
    if (!content || typeof content !== 'object') return content;
    if (content.linkPreview !== undefined) return content; // explicit choice thakle chhobo na
    if (typeof content.text !== 'string' && typeof content.caption !== 'string') return content;
    return { ...content, linkPreview: null };
}

function guardNoLinkPreview(sock) {
    if (!sock || typeof sock.sendMessage !== 'function') return sock;
    const native = sock.sendMessage;
    if (native.__mahiruNoLinkPreview) return sock;
    const guarded = function (jid, content, options) {
        return native.call(this === sock || !this ? sock : this, jid, withoutLinkPreview(content), options);
    };
    guarded.__mahiruNoLinkPreview = true;
    sock.sendMessage = guarded;
    return sock;
}

module.exports = { withoutLinkPreview, guardNoLinkPreview };
