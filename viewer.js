(() => {
  "use strict";

  const out = document.getElementById("out");

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function fail(title, text) {
    document.getElementById("subtitle").textContent = "";
    out.replaceChildren();
    const box = el("div", "state error");
    box.append(el("h2", null, title), document.createTextNode(text));
    out.append(box);
  }

  function fromBase64Url(text) {
    const b64 = text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4);
    const raw = atob(b64);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return bytes;
  }

  async function load() {
    const name = new URLSearchParams(location.search).get("t") || "";
    const key = location.hash.slice(1);

    if (!/^[A-Za-z0-9]{16,40}$/.test(name) || !/^[A-Za-z0-9_-]{43}$/.test(key)) {
      fail("Link not complete", "This link is missing part of the transcript address or its key. Ask the staff team for the full link.");
      return;
    }

    let blob;
    try {
      const response = await fetch(`./t/${name}.bin`, { cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" });
      if (!response.ok) throw new Error(String(response.status));
      blob = new Uint8Array(await response.arrayBuffer());
    } catch (e) {
      fail("Transcript not found", "This transcript doesn't exist, was deleted, or hasn't finished publishing yet. Try again in a minute.");
      return;
    }

    let data;
    try {
      const cryptoKey = await crypto.subtle.importKey("raw", fromBase64Url(key), "AES-GCM", false, ["decrypt"]);
      const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: blob.slice(0, 12) }, cryptoKey, blob.slice(12));
      data = JSON.parse(new TextDecoder().decode(plain));
    } catch (e) {
      fail("Can't open transcript", "The key in this link doesn't match the transcript. Make sure you copied the whole link.");
      return;
    }

    render(data);
  }

  function fmtTime(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    return isNaN(d) ? "" : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  }

  function fmtSize(bytes) {
    if (!bytes && bytes !== 0) return "";
    const units = ["B", "KB", "MB", "GB"];
    let i = 0;
    while (bytes >= 1024 && i < units.length - 1) { bytes /= 1024; i++; }
    return `${bytes.toFixed(i ? 1 : 0)} ${units[i]}`;
  }

  function fmtSpan(a, b) {
    const s = Math.round((new Date(b) - new Date(a)) / 1000);
    if (!isFinite(s) || s < 0) return "";
    if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min`;
    if (s < 86400) return `${Math.floor(s / 3600)}h ${Math.round((s % 3600) / 60)}m`;
    return `${Math.floor(s / 86400)}d ${Math.round((s % 86400) / 3600)}h`;
  }

  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function safeUrl(url) {
    try {
      const u = new URL(url);
      return (u.protocol === "https:" || u.protocol === "http:") ? u.href : null;
    } catch (e) {
      return null;
    }
  }

  function markdown(text) {
    if (!text) return "";
    const blocks = [];
    let html = escapeHtml(text);
    const stash = piece => {
      blocks.push(piece);
      return `\u0000${blocks.length - 1}\u0000`;
    };

    html = html.replace(/```(?:[\w+-]*\n)?([\s\S]*?)```/g, (_, code) => stash(`<pre><code>${code.replace(/^\n|\n$/g, "")}</code></pre>`));
    html = html.replace(/`([^`\n]+)`/g, (_, code) => stash(`<code>${code}</code>`));

    const anchor = (url, label) => {
      const href = safeUrl(url.replace(/&amp;/g, "&"));
      return href ? stash(`<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${label}</a>`) : null;
    };

    html = html
      .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (whole, label, url) => anchor(url, label) || label)
      .replace(/(^|[\s(])(https?:\/\/[^\s<\u0000]+)/g, (whole, lead, url) => lead + (anchor(url, url) || url))
      .replace(/\*\*([\s\S]+?)\*\*/g, "<b>$1</b>")
      .replace(/__([\s\S]+?)__/g, "<u>$1</u>")
      .replace(/\*([^*\n]+)\*/g, "<i>$1</i>")
      .replace(/(^|\W)_([^_\n]+)_(?=\W|$)/g, "$1<i>$2</i>")
      .replace(/~~([\s\S]+?)~~/g, "<s>$1</s>")
      .replace(/^-# (.*)$/gm, "<small>$1</small>")
      .replace(/^&gt; (.*)$/gm, "<blockquote>$1</blockquote>");

    for (let pass = 0; pass < 3 && html.includes("\u0000"); pass++) {
      html = html.replace(/\u0000(\d+)\u0000/g, (_, i) => blocks[Number(i)]);
    }
    return html;
  }

  function render(data) {
    const t = data.ticket || {};
    const number = t.id ? `#${t.id}` : "";
    document.title = `${data.channel || "Ticket"} - Nexus transcript`;
    document.getElementById("title").textContent = `${t.type || "Ticket"} ${number}`.trim();
    document.getElementById("subtitle").textContent = [data.server, data.channel ? `#${data.channel}` : ""].filter(Boolean).join(" · ");

    const who = p => (p && p.name ? `${p.name}${p.id ? ` (${p.id})` : ""}` : "");
    const closedBy = t.closed_by || t.deleted_by;
    const closedAt = t.closed_at || t.deleted_at;
    const info = [
      ["Opened by", who(t.owner)],
      ["Claimed by", who(t.claimed_by)],
      ["Closed by", who(closedBy)],
      ["Priority", t.priority && t.priority !== "Normal" ? t.priority : ""],
      ["Opened", fmtTime(t.opened_at)],
      ["Closed", fmtTime(closedAt)],
      ["Open for", t.opened_at && closedAt ? fmtSpan(t.opened_at, closedAt) : ""],
      ["Messages", String((data.messages || []).length)],
      ["Reason", t.close_reason || ""],
    ];
    const infoBox = document.getElementById("info");
    for (const [label, value] of info) {
      if (!value) continue;
      const cell = el("div");
      cell.append(el("b", null, label), el("span", null, value));
      infoBox.append(cell);
    }

    const answers = Array.isArray(t.answers) ? t.answers.filter(a => a && a.q) : [];
    if (answers.length) {
      const box = document.getElementById("answers");
      const list = el("dl");
      for (const a of answers) list.append(el("dt", null, a.q), el("dd", null, a.a || "—"));
      box.append(el("b", "label", "Answers when the ticket was opened"), list);
      box.hidden = false;
    }

    out.replaceChildren();
    const messages = data.messages || [];
    if (!messages.length) {
      const box = el("div", "state");
      box.append(el("h2", null, "No messages"), document.createTextNode("Nobody wrote anything in this ticket."));
      out.append(box);
      return;
    }

    let last = null;
    for (const m of messages) {
      const a = m.author || {};
      const grouped = last && (last.author || {}).id === a.id && new Date(m.time) - new Date(last.time) < 7 * 60 * 1000;
      out.append(renderMessage(m, grouped));
      last = m;
    }
  }

  function renderMessage(m, grouped) {
    const a = m.author || {};
    const row = el("div", grouped ? "msg cont" : "msg");

    const avatar = el("img", "avatar");
    avatar.alt = "";
    avatar.loading = "lazy";
    avatar.referrerPolicy = "no-referrer";
    const avatarUrl = safeUrl(a.avatar);
    if (avatarUrl) avatar.src = avatarUrl;
    avatar.onerror = () => avatar.removeAttribute("src");
    row.append(avatar);

    const body = el("div", "body");
    if (!grouped) {
      const meta = el("div", "meta");
      const name = el("span", "name", a.name || a.username || "Unknown");
      if (typeof a.color === "string" && /^#[0-9a-fA-F]{6}$/.test(a.color)) name.style.color = a.color;
      name.title = `${a.username || ""} (${a.id || ""})`;
      meta.append(name);
      if (a.bot) meta.append(el("span", "tag", "Bot"));
      meta.append(el("span", "time", fmtTime(m.time)));
      body.append(meta);
    }

    if (m.content) {
      const content = el("div", "content");
      content.innerHTML = markdown(m.content);
      if (m.edited) {
        const edited = el("span", "edited", " (edited)");
        edited.title = fmtTime(m.edited);
        content.append(edited);
      }
      body.append(content);
    }

    for (const file of m.attachments || []) body.append(renderAttachment(file));
    for (const embed of m.embeds || []) body.append(renderEmbed(embed));

    row.append(body);
    return row;
  }

  function renderAttachment(file) {
    const box = el("div", "attach");
    const isImage = (file.type || "").startsWith("image/");
    const dataUrl = typeof file.data === "string" && /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(file.data) ? file.data : null;

    if (isImage && dataUrl) {
      const img = el("img");
      img.src = dataUrl;
      img.alt = file.name || "image";
      img.loading = "lazy";
      box.append(img);
      return box;
    }

    const card = el("div", "file");
    const href = safeUrl(file.url);
    if (href) {
      const link = el("a", null, file.name || "file");
      link.href = href;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      card.append(link);
    } else {
      card.append(document.createTextNode(file.name || "file"));
    }
    card.append(el("small", null, `${fmtSize(file.size)}${isImage ? " · image too large to keep" : " · Discord links expire after a while"}`));
    box.append(card);
    return box;
  }

  function renderEmbed(e) {
    const box = el("div", "embed");
    if (typeof e.color === "number") box.style.borderLeftColor = `#${e.color.toString(16).padStart(6, "0")}`;

    if (e.author && e.author.name) box.append(el("div", "author", e.author.name));

    if (e.title) {
      const title = el("div", "title");
      const href = e.url && safeUrl(e.url);
      if (href) {
        const link = el("a", null, e.title);
        link.href = href;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        title.append(link);
      } else {
        title.textContent = e.title;
      }
      box.append(title);
    }

    if (e.description) {
      const desc = el("div", "desc");
      desc.innerHTML = markdown(e.description);
      box.append(desc);
    }

    if (Array.isArray(e.fields) && e.fields.length) {
      const fields = el("div", "fields");
      for (const f of e.fields) {
        const field = el("div", f.inline ? "field inline" : "field");
        const value = el("div");
        value.innerHTML = markdown(f.value || "");
        field.append(el("b", null, f.name || ""), value);
        fields.append(field);
      }
      box.append(fields);
    }

    const image = e.image && safeUrl(e.image.url);
    if (image) {
      const img = el("img", "big");
      img.src = image;
      img.alt = "";
      img.loading = "lazy";
      img.referrerPolicy = "no-referrer";
      img.onerror = () => img.remove();
      box.append(img);
    }

    const footerParts = [];
    if (e.footer && e.footer.text) footerParts.push(e.footer.text);
    if (e.timestamp) footerParts.push(fmtTime(e.timestamp));
    if (footerParts.length) box.append(el("div", "footer", footerParts.join(" · ")));

    return box;
  }

  load();
})();
