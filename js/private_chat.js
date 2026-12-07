"use strict";

(function () {
    const app = window.SkillFlex;
    if (!app) return;
    document.body.insertAdjacentHTML("beforeend", `
        <button class="button primary-button chat-launcher" id="chatLauncher" type="button" data-open-chat>Campus chat</button>
        <dialog class="modal chat-modal" id="chatModal" aria-labelledby="chatTitle">
            <div class="modal-header"><h2 id="chatTitle">Private campus chat</h2>
                <button class="modal-close" type="button" data-close-dialog aria-label="Close chat">&times;</button></div>
            <p class="chat-identity" id="chatIdentity"></p>
            <label for="chatContact">Chat with</label>
            <select id="chatContact"><option value="">Choose a BUBT member</option></select>
            <p class="chat-task" id="chatTask" hidden></p>
            <div class="chat-messages" id="chatMessages" aria-live="polite"></div>
            <form id="chatForm" class="chat-compose">
                <label class="sr-only" for="chatContent">Message</label>
                <textarea id="chatContent" maxlength="4000" rows="2" placeholder="Write a message..." required disabled></textarea>
                <button class="button primary-button" type="submit" disabled>Send</button>
            </form>
            <p id="chatStatus" role="status"></p>
        </dialog>
    `);
    const modal = document.querySelector("#chatModal");
    const contact = document.querySelector("#chatContact");
    const messages = document.querySelector("#chatMessages");
    const status = document.querySelector("#chatStatus");
    const form = document.querySelector("#chatForm");
    const content = document.querySelector("#chatContent");
    const taskBadge = document.querySelector("#chatTask");
    const submit = form.querySelector("button");
    let timer;
    let version = 0;
    let openVersion = 0;
    let sending = false;
    let loadingContacts = false;
    let activeTask = null;
    let postView = false;
    let renderedConversation = null;
    const messageNodes = new Map();
    let contactSignature = "";
    const POLL_INTERVAL = 2000;

    function selectionKey() {
        return `skillflex.chat:${app.getIdentity().student_id}`;
    }
    function readSelection() {
        try {
            const saved = JSON.parse(sessionStorage.getItem(selectionKey()) || "null");
            if (!saved) return null;
            const task = saved.task;
            if (task && (!Number.isInteger(task.id) || task.id <= 0 || typeof task.title !== "string" || !/^\d{11}$/.test(task.creator_id))) return null;
            const ownPost = task?.creator_id === app.getIdentity().student_id;
            const viewingPost = ownPost && (saved.viewPost === true || saved.peerId === app.getIdentity().student_id);
            const peerId = saved.peerId === app.getIdentity().student_id ? "" : saved.peerId;
            if (!/^\d{11}$/.test(peerId) && !(viewingPost && peerId === "")) return null;
            return { peerId, task: task || null, viewPost: viewingPost, isOpen: saved.isOpen === true };
        } catch { return null; }
    }
    function saveSelection(isOpen = modal.open) {
        try {
            if (loadingContacts) {
                const saved = readSelection();
                if (!isOpen && saved) sessionStorage.setItem(selectionKey(), JSON.stringify({ ...saved, isOpen: false }));
                return;
            }
            sessionStorage.setItem(selectionKey(), JSON.stringify({
                peerId: contact.value, task: activeTask, viewPost: postView, isOpen
            }));
        } catch {
            // Storage restrictions should never interrupt an active conversation.
        }
    }
    function messageTime(value) {
        // SQLite CURRENT_TIMESTAMP is UTC but has no timezone suffix.
        const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?$/.test(value)
            ? value.replace(" ", "T") + "Z" : value;
        const timestamp = new Date(normalized);
        if (Number.isNaN(timestamp.getTime())) return "";
        const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short",
            ...(timestamp.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}) }).format(timestamp);
        const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: true }).format(timestamp);
        return `<time datetime="${timestamp.toISOString()}">${app.escapeHtml(day)}, ${app.escapeHtml(time)}</time>`;
    }

    function showTask() {
        taskBadge.hidden = !activeTask;
        const label = activeTask ? `Task: ${activeTask.title} (#${activeTask.id})` : "";
        if (taskBadge.textContent !== label) taskBadge.textContent = label;
    }
    function setStatus(text) {
        if (status.textContent !== text) status.textContent = text;
    }
    function emptyFeed(text) {
        if (messages.children.length === 1 && messages.firstElementChild.classList.contains("chat-empty") && messages.firstElementChild.textContent === text) return;
        const placeholder = document.createElement("p");
        placeholder.className = "chat-empty";
        placeholder.textContent = text;
        messages.replaceChildren(placeholder);
    }
    function resetFeed(text = "") {
        renderedConversation = null;
        messageNodes.clear();
        if (text) emptyFeed(text);
        else messages.replaceChildren();
    }
    function updateComposer() {
        const available = Boolean(modal.open && contact.value && contact.value !== app.getIdentity()?.student_id && !sending && !loadingContacts);
        if (content.disabled !== !available) content.disabled = !available;
        if (submit.disabled !== !available) submit.disabled = !available;
    }
    function render(rows, currentVersion) {
        if (currentVersion !== version || !modal.open) return;
        const identity = app.getIdentity();
        const conversation = `${contact.value}:${activeTask?.id ?? "all"}`;
        if (renderedConversation !== conversation) {
            messageNodes.clear();
            messages.replaceChildren();
            renderedConversation = conversation;
        }
        const newRows = rows.filter(message => !messageNodes.has(message.id));
        if (!rows.length) { emptyFeed("No messages yet. Say hello."); return; }
        if (!newRows.length) return;
        const atBottom = messages.scrollTop + messages.clientHeight >= messages.scrollHeight - 40;
        const fragment = document.createDocumentFragment();
        newRows.forEach(message => {
            const bubble = document.createElement("article");
            bubble.className = `chat-bubble${message.sender_id === identity.student_id ? " chat-own" : ""}`;
            bubble.dataset.messageId = message.id;
            bubble.innerHTML = `
                <strong>${message.sender_id === identity.student_id ? "You" : app.escapeHtml(message.sender_name)}</strong>
                ${!activeTask && message.task_id ? `<small>Task: ${app.escapeHtml(message.task_title)} (#${message.task_id})</small>` : ""}
                <p>${app.escapeHtml(message.is_encrypted ? "Earlier encrypted message (preserved)." : message.message_text ?? message.content)}</p>
                <small>${messageTime(message.created_at)}</small>
            `;
            messageNodes.set(message.id, bubble);
            fragment.append(bubble);
        });
        messages.querySelector(".chat-empty")?.remove();
        messages.append(fragment);
        if (atBottom) messages.scrollTop = messages.scrollHeight;
    }
    async function fetchContacts() {
        const [directory, participants] = await Promise.all([
            app.apiRequest("/api/chat/users"),
            postView ? app.apiRequest(`/api/chat/users?task_id=${activeTask.id}`) : Promise.resolve(null)
        ]);
        if (!Array.isArray(directory.users) || (participants && !Array.isArray(participants.users))) {
            throw new Error("Invalid contact response. Please retry.");
        }
        return { directory, participants };
    }
    function applyContacts({ directory, participants }, preferredPeer = "", preserveSelection = true) {
        const identity = app.getIdentity();
        if (participants?.task) { activeTask = participants.task; showTask(); }
        const users = directory.users.filter(user => user.student_id !== identity.student_id);
        const byId = new Map(users.map(user => [user.student_id, user]));
        const participantsById = new Map((participants?.users || []).filter(user => byId.has(user.student_id)).map(user => [user.student_id, user]));
        const groups = new Map();
        function add(group, user, flags = user) {
            if (!groups.has(group)) groups.set(group, []);
            groups.get(group).push({ id: user.student_id,
                label: `${user.full_name} (ID: ${user.student_id}) | ${user.role}${flags.has_messages ? " (Active chat)" : flags.has_bid ? " (Proposal)" : ""}` });
        }
        if (postView) {
            participantsById.forEach(user => add(user.has_messages ? "Messages on this post" : "Proposals on this post", user));
            users.filter(user => !participantsById.has(user.student_id)).forEach(user => add("Other BUBT members", user));
        } else {
            users.forEach(user => add(user.has_messages ? "Active conversations" : "BUBT directory", user));
        }
        const signature = JSON.stringify([...groups]);
        const preferred = preferredPeer || (preserveSelection ? contact.value : "");
        if (signature !== contactSignature) {
            const fragment = document.createDocumentFragment();
            fragment.append(new Option(postView ? "Choose a sender, bidder, or BUBT member" : "Choose a BUBT member", ""));
            groups.forEach((options, label) => {
                const group = document.createElement("optgroup");
                group.label = label;
                options.forEach(option => group.append(new Option(option.label, option.id)));
                fragment.append(group);
            });
            contact.replaceChildren(fragment);
            contactSignature = signature;
        }
        const candidates = postView ? [...participantsById.values()] : users;
        const selected = byId.get(preferred) || candidates.find(user => user.has_incoming)
            || candidates.find(user => user.has_messages) || (postView ? candidates[0] : null);
        if (contact.value !== (selected?.student_id || "")) contact.value = selected?.student_id || "";
    }
    async function refresh() {
        clearTimeout(timer);
        if (!modal.open || loadingContacts) return;
        const started = performance.now();
        const peer = contact.value;
        const currentVersion = ++version;
        if (!peer) {
            try {
                const contacts = await fetchContacts();
                if (version !== currentVersion || !modal.open) return;
                applyContacts(contacts);
                updateComposer(); saveSelection();
                if (contact.value) { refresh(); return; }
                emptyFeed(postView ? "No chats or proposals yet. Choose any BUBT member above to start a conversation." : "Choose a member to start a conversation.");
                setStatus("");
            } catch (error) {
                if (version === currentVersion) setStatus(error.message);
            } finally {
                if (version === currentVersion && modal.open) timer = setTimeout(refresh, Math.max(0, POLL_INTERVAL - (performance.now() - started)));
            }
            return;
        }
        if (peer === app.getIdentity().student_id) {
            contact.value = "";
            updateComposer();
            resetFeed("Choose another member to start a conversation.");
            return;
        }
        try {
            const query = new URLSearchParams({ receiver_id: peer });
            if (activeTask) query.set("task_id", activeTask.id);
            const data = await app.apiRequest(`/api/chat/messages?${query}`);
            if (version !== currentVersion || !modal.open) return;
            if (!Array.isArray(data.messages)) throw new Error("Invalid conversation response. Please retry.");
            if (activeTask && data.task) { activeTask = data.task; showTask(); saveSelection(); }
            render(data.messages, currentVersion);
            setStatus("");
        } catch (error) {
            if (version === currentVersion && modal.open && activeTask && error.status === 404) {
                activeTask = null; postView = false; showTask(); saveSelection();
                refresh();
                return;
            }
            if (version === currentVersion) setStatus(error.message);
        } finally {
            if (version === currentVersion && modal.open) {
                timer = setTimeout(refresh, Math.max(0, POLL_INTERVAL - (performance.now() - started)));
            }
        }
    }
    async function openChat(peer = "", task = null, viewPost = false) {
        await app.ready;
        if (!peer && !task) {
            const saved = readSelection();
            // Navbar/launcher opens the full contact list so incoming chats stay discoverable.
            // Keep a selected task conversation, but do not restore an empty post-only list here.
            if (saved) { peer = saved.peerId; task = saved.peerId ? saved.task : null; }
        }
        const identity = app.getIdentity();
        if (peer === identity.student_id) { peer = ""; viewPost = task?.creator_id === identity.student_id; }
        const requestVersion = ++openVersion;
        version++;
        clearTimeout(timer);
        activeTask = task;
        postView = viewPost && task?.creator_id === identity.student_id;
        showTask();
        resetFeed();
        content.value = "";
        loadingContacts = true;
        contact.disabled = true;
        content.disabled = true;
        submit.disabled = true;
        if (!modal.open) modal.showModal();
        document.querySelector("#chatIdentity").textContent = `You: ${identity.full_name} (ID: ${identity.student_id}) | ${identity.role}`;
        setStatus("Loading conversation...");
        try {
            const contacts = await fetchContacts();
            if (requestVersion !== openVersion || !modal.open) return;
            applyContacts(contacts, peer, false);
            loadingContacts = false;
            updateComposer();
            saveSelection();
            setStatus("");
            await refresh();
        } catch (error) { if (requestVersion === openVersion) setStatus(error.message); }
        finally {
            if (requestVersion === openVersion) {
                loadingContacts = false; contact.disabled = sending;
            }
        }
    }
    app.openChat = openChat;
    document.addEventListener("click", event => {
        const button = event.target.closest("[data-open-chat]");
        if (!button) return;
        event.preventDefault();
        document.querySelector("#mainMenu")?.classList.remove("open");
        document.querySelector(".menu-button")?.setAttribute("aria-expanded", "false");
        const task = app.getTasks().find(item => item.id === Number(button.dataset.taskId));
        openChat(button.dataset.peerId || "", task || null, button.hasAttribute("data-view-post"));
    });
    modal.addEventListener("close", () => {
        // A queued close event can arrive after the user has opened another task.
        if (modal.open) return;
        saveSelection(false);
        clearTimeout(timer); version++; openVersion++;
        loadingContacts = false;
        content.value = ""; resetFeed();
    });
    contact.addEventListener("change", () => {
        // Post views stay tied to that task; directory contact changes show the full private pair history.
        if (!postView) activeTask = null;
        saveSelection();
        showTask(); content.value = ""; resetFeed("Loading conversation...");
        updateComposer();
        refresh();
    });
    form.addEventListener("submit", async event => {
        event.preventDefault();
        if (sending || submit.disabled) return;
        const peer = contact.value;
        const text = content.value.trim();
        if (!peer || !text) return;
        sending = true;
        updateComposer(); contact.disabled = true;
        const requestVersion = openVersion;
        try {
            await app.apiRequest("/api/chat/messages", {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ receiver_id: peer, message_text: text, is_encrypted: false, task_id: activeTask?.id ?? null })
            });
            if (requestVersion !== openVersion || !modal.open) return;
            content.value = "";
            await refresh();
        } catch (error) { if (requestVersion === openVersion) setStatus(error.message); }
        finally { sending = false; contact.disabled = loadingContacts; updateComposer(); }
    });
    document.addEventListener("visibilitychange", () => {
        if (!document.hidden && modal.open && !loadingContacts) refresh();
    });
    app.ready.then(() => {
        const saved = readSelection();
        if (saved?.isOpen && !modal.open) openChat(saved.peerId, saved.task, saved.viewPost);
    });
})();
