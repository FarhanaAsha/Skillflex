"use strict";

(function () {
    const app = window.SkillFlex;
    const transactionBody = document.querySelector("#transactionBody");
    if (!app || !transactionBody) return;
    const releaseButton = document.querySelector("#releaseEscrowButton");
    const withdrawButton = document.querySelector("#withdrawButton");
    const downloadButton = document.querySelector("#downloadButton");
    const retryButton = document.querySelector("#walletRetryButton");
    const modal = document.querySelector("#withdrawModal");
    const form = document.querySelector("#withdrawForm");
    const amountInput = document.querySelector("#withdrawAmount");
    const errorBox = document.querySelector("#withdrawError");
    const submitButton = form.querySelector('[type="submit"]');
    const currency = "\u09f3";
    const money = amount => new Intl.NumberFormat("en-BD", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount);
    const localDate = value => {
        const date = new Date(value);
        return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat("en-GB", {
            day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true
        }).format(date);
    };
    let wallet = null;
    let busy = false;
    const selectedTask = Number(new URLSearchParams(location.search).get("task_id")) || null;

    function updateControls() {
        releaseButton.disabled = busy || !wallet;
        document.querySelectorAll("[data-wallet-task-action]").forEach(button => { button.disabled = busy; });
        withdrawButton.disabled = busy || !wallet || wallet.available <= 0;
        downloadButton.disabled = busy || !wallet;
        submitButton.disabled = busy;
        amountInput.disabled = busy;
        form.querySelector('[data-close-dialog]').disabled = busy;
        modal.querySelector('.modal-close').disabled = busy;
        modal.dataset.staticBackdrop = String(busy);
    }
    function renderWallet() {
        document.querySelector("#lockedAmount").textContent = currency + money(wallet.locked);
        document.querySelector("#platformFee").textContent = currency + money(wallet.platformFee);
        document.querySelector("#availableBalance").textContent = currency + money(wallet.available);
        document.querySelector("#activeEscrows").textContent = `${wallet.activeEscrows} active`;
        document.querySelector("#walletActionHint").textContent = "Simulate task approval releases an eligible escrow or adds a BDT 1,200 illustrative payout, less the 15% fee. Only the funding client can approve a real task.";
        const me = app.getIdentity().student_id;
        const taskEscrows = wallet.escrows.filter(escrow => escrow.task_id && (!selectedTask || escrow.task_id === selectedTask));
        const legacy = wallet.escrows.filter(escrow => !escrow.task_id && escrow.status === "Locked");
        document.querySelector("#walletEscrows").innerHTML = (selectedTask ? '<p><a href="wallet.html">View all task escrows</a></p>' : "") +
            (taskEscrows.length ? taskEscrows.map(escrow => `
                <article class="bid-item"><strong>${app.escapeHtml(escrow.title)} · Task #${escrow.task_id}</strong>
                    <small>Client: ${app.escapeHtml(escrow.client_name)} (ID: ${escrow.client_id})</small>
                    <small>Member: ${app.escapeHtml(escrow.provider_name)} (ID: ${escrow.provider_id})</small>
                    <p>Escrow ${currency}${money(escrow.amount)} · Fee (15%) ${currency}${money(escrow.fee)} · Member payout ${currency}${money(escrow.net)}</p>
                    <p>${escrow.status === "Released" ? "Client approved · Payment released" : escrow.work_status === "Submitted" ? "Completed work awaiting client approval" : "Funds locked · Work in progress"}</p>
                    ${escrow.status === "Locked" && escrow.client_id === me && escrow.work_status === "Submitted" ? `<button class="button primary-button" type="button" data-wallet-task-action="approve" data-task-id="${escrow.task_id}">Approve completed work &amp; release payment</button>` : ""}
                    ${escrow.status === "Locked" && escrow.provider_id === me && escrow.work_status === "In progress" ? `<button class="button primary-button" type="button" data-wallet-task-action="submit-work" data-task-id="${escrow.task_id}">Mark work completed</button>` : ""}
                    <a class="button quiet-button" href="browse-tasks.html#task-${escrow.task_id}">View task &amp; chat</a>
                </article>`).join("") : '<p>Accept and fund a proposal in <a href="browse-tasks.html">Browse Tasks</a> to create a task escrow.</p>') +
            (!selectedTask && legacy.length ? `<details><summary>Unlinked escrow records (${legacy.length})</summary>${legacy.map(escrow => `<p>${app.escapeHtml(escrow.title)} · ${currency}${money(escrow.amount)} · Client not linked</p>`).join("")}<small>The quick approval helper applies to these records.</small></details>` : "");
        transactionBody.innerHTML = wallet.transactions.map(transaction => `
            <tr>
                <td><strong>${app.escapeHtml(transaction.title)}</strong><small>${app.escapeHtml(transaction.id)}</small>
                    ${transaction.task_id ? `<small>Task #${transaction.task_id} · Client: ${app.escapeHtml(transaction.client_name)} · Member: ${app.escapeHtml(transaction.provider_name)}</small>` : ""}
                    ${transaction.type === "Task payout" ? `<small>Gross ${currency}${money(transaction.gross)} | Fee (15%) ${currency}${money(transaction.fee)}</small>` : ""}
                </td>
                <td>${app.escapeHtml(localDate(transaction.created_at))}</td>
                <td>${app.escapeHtml(transaction.type)}</td>
                <td><span class="pill ${transaction.status === "Completed" ? "success" : "warning"}">${app.escapeHtml(transaction.status)}</span></td>
                <td class="transaction-amount${transaction.amount > 0 ? " positive" : ""}">${transaction.amount >= 0 ? "+" : "\u2212"} ${currency}${money(Math.abs(transaction.amount))}</td>
            </tr>
        `).join("");
        updateControls();
    }
    async function loadWallet() {
        busy = true; updateControls();
        try {
            const data = await app.apiRequest("/api/wallet");
            wallet = data.wallet;
            renderWallet();
            document.querySelector("#walletStatus").textContent = "";
            retryButton.hidden = true;
        } catch (error) {
            document.querySelector("#walletStatus").textContent = error.message;
            retryButton.hidden = false;
        } finally { busy = false; updateControls(); }
    }
    async function performAction(endpoint, body = {}) {
        busy = true; updateControls();
        try {
            const data = await app.apiRequest(endpoint, {
                method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
            });
            wallet = data.wallet;
            renderWallet();
            document.querySelector("#walletStatus").textContent = data.message || "";
            return data;
        } finally { busy = false; updateControls(); }
    }
    releaseButton.addEventListener("click", async () => {
        if (busy || !wallet) return;
        try {
            const data = await performAction("/api/wallet/approve");
            app.notify(data.action === "released" ? "Task approved. Net payout added to Available Balance."
                : data.message);
        } catch (error) { app.notify(error.message); }
    });
    document.querySelector("#walletEscrows").addEventListener("click", async event => {
        const button = event.target.closest("[data-wallet-task-action]");
        if (!button || busy) return;
        try {
            const data = await performAction(`/api/tasks/${button.dataset.taskId}/${button.dataset.walletTaskAction}`);
            app.notify(data.message);
        } catch (error) { app.notify(error.message); }
    });
    withdrawButton.addEventListener("click", () => {
        if (busy || !wallet || wallet.available <= 0) return;
        amountInput.max = wallet.available.toFixed(2);
        amountInput.value = Math.min(1000, wallet.available).toFixed(2);
        document.querySelector("#withdrawAvailable").textContent = `Available: ${currency}${money(wallet.available)}`;
        errorBox.textContent = "";
        modal.showModal();
        amountInput.focus(); amountInput.select();
    });
    modal.addEventListener("cancel", event => { if (busy) event.preventDefault(); });
    form.addEventListener("submit", async event => {
        event.preventDefault();
        if (busy || !wallet) return;
        const amount = amountInput.value.trim();
        if (!/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(amount) || Number(amount) <= 0) {
            errorBox.textContent = "Enter an amount greater than zero, with at most two decimal places.";
            amountInput.focus(); return;
        }
        if (Math.round(Number(amount) * 100) > Math.round(wallet.available * 100)) {
            errorBox.textContent = "Withdrawal amount cannot exceed Available Balance.";
            amountInput.focus(); return;
        }
        errorBox.textContent = "";
        try {
            await performAction("/api/wallet/withdraw", { amount });
            modal.close();
            app.notify(`${currency}${money(Number(amount))} withdrawn from Available Balance.`);
        } catch (error) {
            errorBox.textContent = error.message;
            if (error.status === 400) {
                await loadWallet();
                amountInput.max = wallet.available.toFixed(2);
                document.querySelector("#withdrawAvailable").textContent = `Available: ${currency}${money(wallet.available)}`;
            }
        }
    });
    function csvCell(value) {
        let text = String(value);
        if (/^[=+@\t\r]/.test(text) || (text.startsWith("-") && !/^-\d+(?:\.\d+)?$/.test(text))) text = "'" + text;
        return `"${text.replace(/"/g, '""')}"`;
    }
    downloadButton.addEventListener("click", () => {
        if (busy || !wallet) return;
        const header = ["Transaction", "Reference", "Date (local)", "Type", "Status", "Task ID", "Client", "Member", "Gross (BDT)", "Fee (BDT)", "Amount (BDT)"];
        const rows = wallet.transactions.map(transaction => [transaction.title, transaction.id, localDate(transaction.created_at),
            transaction.type, transaction.status, transaction.task_id || "", transaction.client_name || "", transaction.provider_name || "", transaction.gross.toFixed(2), transaction.fee.toFixed(2), transaction.amount.toFixed(2)]);
        const csv = "\uFEFF" + [header, ...rows].map(row => row.map(csvCell).join(",")).join("\r\n");
        const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
        const link = document.createElement("a");
        link.href = url; link.download = `skillflex-wallet-${app.getIdentity().student_id}.csv`;
        document.body.append(link); link.click(); link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        app.notify("Current transaction history downloaded.");
    });
    retryButton.addEventListener("click", loadWallet);
    document.addEventListener("visibilitychange", () => {
        if (!document.hidden && wallet && !busy && !modal.open) loadWallet();
    });
    updateControls();
    app.ready.then(loadWallet);
})();
