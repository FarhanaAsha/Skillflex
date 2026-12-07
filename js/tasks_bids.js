"use strict";

(function () {
    const app = window.SkillFlex;
    if (!app) return;

    const taskForm = document.querySelector("#taskForm");
    const taskFeed = document.querySelector("#taskFeed");
    let savedBids = [];
    let followedTaskLink = false;

    function renderBids(task) {
        const me = app.getIdentity().student_id;
        const bids = savedBids.filter(bid => bid.task_id === task.id);
        if (!bids.length) return "";
        return `<details class="task-bids"><summary>${task.creator_id === me ? `Received bids (${bids.length})` : "Your bid"}</summary>${bids.map(bid => `
            <article class="bid-item">
                <strong>${app.escapeHtml(bid.bidder_name)}</strong>
                <small>${app.escapeHtml(bid.bidder_id)} | BDT ${app.formatMoney(bid.amount)} | ${bid.delivery_days} days</small>
                <p>${app.escapeHtml(bid.message)}</p>
                ${task.creator_id === me && !task.escrow_id ? `<button class="button primary-button" type="button" data-fund-task="${task.id}" data-bid-id="${bid.id}">Accept &amp; fund escrow</button>` : ""}
                <button class="button quiet-button" type="button" data-open-chat data-task-id="${task.id}" data-peer-id="${app.escapeHtml(task.creator_id === me ? bid.bidder_id : task.creator_id)}">
                    ${task.creator_id === me ? "Chat with bidder" : "Chat with poster"}
                </button>
            </article>`).join("")}</details>`;
    }

    function renderTaskEscrow(task) {
        if (!task.escrow_id) return "";
        const me = app.getIdentity().student_id;
        return `<section class="task-bids"><strong>${task.escrow_status === "Released" ? "Completed and paid" : task.work_status === "Submitted" ? "Completed work awaiting client approval" : "Escrow funded · Work in progress"}</strong>
            <p>${app.escapeHtml(task.provider_name)} (ID: ${app.escapeHtml(task.provider_id)}) · BDT ${app.formatMoney(task.escrow_amount)}</p>
            ${task.escrow_status === "Locked" && task.provider_id === me && task.work_status === "In progress" ? `<button class="button primary-button" type="button" data-task-action="submit-work" data-task-id="${task.id}">Mark work completed</button>` : ""}
            ${task.escrow_status === "Locked" && task.creator_id === me && task.work_status === "Submitted" ? `<button class="button primary-button" type="button" data-task-action="approve" data-task-id="${task.id}">Approve completed work &amp; release payment</button>` : ""}
            ${task.creator_id === me || task.provider_id === me ? `<a class="button quiet-button" href="wallet.html?task_id=${task.id}">View task escrow</a>` : ""}
        </section>`;
    }

    function setMinimumDeadline() {
        const deadlineInput = document.querySelector("#taskDeadline");
        if (!deadlineInput) return;

        const tomorrow = new Date();
        tomorrow.setDate(tomorrow.getDate() + 1);
        const localDate = new Date(tomorrow.getTime() - tomorrow.getTimezoneOffset() * 60000)
            .toISOString()
            .split("T")[0];
        deadlineInput.min = localDate;
    }

    function renderRecentTasks() {
        const recentContainer = document.querySelector("#recentTasks");
        if (!recentContainer) return;

        const recentTasks = app.getTasks().slice(0, 3);
        if (recentTasks.length === 0) {
            recentContainer.innerHTML = '<p class="empty-message">Your new tasks will appear here.</p>';
            return;
        }

        recentContainer.innerHTML = recentTasks.map((task) => `
            <div class="recent-item">
                <strong>${app.escapeHtml(task.title)}</strong>
                <small>${app.escapeHtml(task.category)} • ৳${app.formatMoney(task.budget)}</small>
            </div>
        `).join("");
    }

    async function submitTask(event) {
        event.preventDefault();
        const formData = new FormData(taskForm);
        const newTask = {
            title: formData.get("taskTitle").trim(),
            category: formData.get("taskCategory"),
            budget: Number(formData.get("taskBudget")),
            deadline: formData.get("taskDeadline"),
            description: formData.get("taskDescription").trim()
        };

        const submitButton = taskForm.querySelector('[type="submit"]');
        submitButton.disabled = true;
        try {
            await app.createTask(newTask);
            taskForm.reset();
            setMinimumDeadline();
            renderRecentTasks();
            app.notify(`"${newTask.title}" was added to the task feed.`);
        } catch (error) {
            app.notify(error.message || "Could not save the task. Please try again.");
        } finally {
            submitButton.disabled = false;
        }
    }

    function getVisibleTasks() {
        const category = document.querySelector("#taskFilter").value;
        const searchText = document.querySelector("#taskSearch").value.trim().toLowerCase();

        return app.getTasks().filter((task) => {
            const categoryMatches = category === "All" || task.category === category;
            const searchMatches = task.title.toLowerCase().includes(searchText) ||
                task.description.toLowerCase().includes(searchText);
            return categoryMatches && searchMatches;
        });
    }

    function renderTaskFeed() {
        if (!taskFeed) return;
        const visibleTasks = getVisibleTasks();
        const emptyMessage = document.querySelector("#emptyTasks");
        const resultCount = document.querySelector("#taskResultCount");

        taskFeed.innerHTML = visibleTasks.map((task) => `
            <article class="card task-card" id="task-${task.id}">
                <div class="task-card-top">
                    <span class="tag">${app.escapeHtml(task.category)}</span>
                    <span class="pill success">${task.escrow_status === "Released" ? "Completed" : task.escrow_id ? "Assigned" : "Open"}</span>
                </div>
                <h2>${app.escapeHtml(task.title)}</h2>
                <p>${app.escapeHtml(task.description)}</p>
                <small class="task-poster">Posted by ${app.escapeHtml(task.creator_name)} (ID: ${app.escapeHtml(task.creator_id)})</small>
                <ul class="task-details">
                    <li><span>Budget</span><strong>৳${app.formatMoney(task.budget)}</strong></li>
                    <li><span>Deadline</span><strong>${app.formatDate(task.deadline)}</strong></li>
                </ul>
                <div class="button-row">
                    ${task.creator_id !== app.getIdentity().student_id ? `
                        ${!task.escrow_id ? `<button class="button primary-button bid-button" type="button" data-task-id="${app.escapeHtml(task.id)}">${savedBids.some(bid => bid.task_id === task.id) ? "Update Proposal" : "Submit a Proposal"}</button>` : ""}
                        <button class="button quiet-button" type="button" data-open-chat data-task-id="${task.id}" data-peer-id="${app.escapeHtml(task.creator_id)}">Chat</button>
                    ` : `<button class="button quiet-button" type="button" data-open-chat data-view-post data-task-id="${task.id}">Your Post (View Chats)</button>`}
                </div>
                ${renderBids(task)}
                ${renderTaskEscrow(task)}
            </article>
        `).join("");

        emptyMessage.hidden = visibleTasks.length !== 0;
        resultCount.textContent = `${visibleTasks.length} ${visibleTasks.length === 1 ? "task" : "tasks"} available`;
    }

    function openBidModal(taskId) {
        const task = app.getTasks().find((item) => item.id === Number(taskId));
        const bidModal = document.querySelector("#bidModal");
        if (!task || !bidModal) return;

        document.querySelector("#bidTaskId").value = task.id;
        document.querySelector("#bidTaskName").textContent = task.title;
        document.querySelector("#bidAmount").value = task.budget;
        const existing = savedBids.find(bid => bid.task_id === task.id && bid.bidder_id === app.getIdentity().student_id);
        document.querySelector("#bidAmount").value = existing?.amount ?? task.budget;
        document.querySelector("#bidDays").value = existing?.delivery_days ?? 3;
        document.querySelector("#bidMessage").value = existing?.message ?? "";
        document.querySelector("#bidIdentity").textContent = `Bidding as ${app.getIdentity().full_name} | ${app.getIdentity().student_id}`;
        bidModal.showModal();
    }

    async function submitBid(event) {
        event.preventDefault();
        const bidForm = event.currentTarget;
        const formData = new FormData(bidForm);
        const task = app.getTasks().find((item) => item.id === Number(formData.get("taskId")));
        const bid = {
            amount: Number(formData.get("amount")),
            delivery_days: Number(formData.get("deliveryDays")),
            message: formData.get("message").trim()
        };
        const button = bidForm.querySelector('[type="submit"]');
        if (button.disabled) return;
        button.disabled = true;
        try {
            const data = await app.apiRequest(`/api/tasks/${task.id}/bids`, {
                method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(bid)
            });
            savedBids = savedBids.filter(item => item.task_id !== task.id).concat(data.bids);
            document.querySelector("#bidModal").close();
            bidForm.reset();
            renderTaskFeed();
            app.notify(`Bid saved as ${app.getIdentity().full_name}.`);
        } catch (error) { app.notify(error.message); }
        finally { button.disabled = false; }
    }

    // Refresh tasks and the proposals visible to this authenticated member.
    async function loadPageTasks() {
        if (taskFeed) document.querySelector("#taskResultCount").textContent = "Loading tasks...";
        try {
            await app.loadTasks();
            if (taskFeed) {
                const data = await app.apiRequest("/api/bids");
                if (!Array.isArray(data.bids)) throw new Error("Invalid bid response. Please retry.");
                savedBids = data.bids;
            }
            renderRecentTasks();
            renderTaskFeed();
            if (!followedTaskLink && /^#task-\d+$/.test(location.hash)) {
                document.querySelector(location.hash)?.scrollIntoView({ block: "start" });
                followedTaskLink = true;
            }
        } catch (error) {
            if (taskFeed) document.querySelector("#taskResultCount").textContent = "Could not load tasks";
            app.notify(error.message || "Could not load tasks. Check that Flask is running.");
        }
    }

    if (taskForm) {
        // Preserve the existing panel layout while replacing its demo label.
        document.querySelector(".recent-card .pill").textContent = "Latest tasks";
        setMinimumDeadline();
        taskForm.addEventListener("submit", submitTask);
    }

    if (taskFeed) {
        document.querySelector("#refreshTasks").addEventListener("click", loadPageTasks);
        document.querySelector("#taskFilter").addEventListener("change", renderTaskFeed);
        document.querySelector("#taskSearch").addEventListener("input", renderTaskFeed);
        taskFeed.addEventListener("click", (event) => {
            const bidButton = event.target.closest(".bid-button");
            if (bidButton) openBidModal(bidButton.dataset.taskId);
            const action = event.target.closest("[data-fund-task], [data-task-action]");
            if (action && !action.disabled) {
                action.disabled = true;
                const taskId = action.dataset.fundTask || action.dataset.taskId;
                const route = action.dataset.fundTask ? "escrow" : action.dataset.taskAction;
                app.apiRequest(`/api/tasks/${taskId}/${route}`, {
                    method: "POST", headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(action.dataset.fundTask ? { bid_id: Number(action.dataset.bidId) } : {})
                }).then(data => { app.notify(data.message); return loadPageTasks(); })
                    .catch(error => app.notify(error.message)).finally(() => { action.disabled = false; });
            }
        });
        document.querySelector("#bidForm").addEventListener("submit", submitBid);
    }
    if (taskForm || taskFeed) app.ready.then(loadPageTasks);
})();
