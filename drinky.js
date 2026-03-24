const API_BASE = "https://crm.skch.cz/ajax0/procedure.php";
let selectedCounts = {};

const Cookie = {
    set(name, value, days = 7) {
        const d = new Date();
        d.setTime(d.getTime() + (days * 24 * 60 * 60 * 1000));
        document.cookie = `${name}=${value};expires=${d.toUTCString()};path=/`;
    },
    get(name) {
        const v = document.cookie.match('(^|;) ?' + name + '=([^;]*)(;|$)');
        return v ? v[2] : null;
    }
};

window.changeCount = function(name, delta) {
    if (selectedCounts[name] === undefined) selectedCounts[name] = 0;
    
    let current = selectedCounts[name] + delta;
    if (current < 0) current = 0;
    
    selectedCounts[name] = current;
    const safeId = btoa(name).replace(/=/g, ""); 
    const countElement = document.getElementById(`cnt-${safeId}`);
    if (countElement) countElement.innerText = current;
};

document.addEventListener('DOMContentLoaded', () => {
    loadUsers();
    loadDrinks();
    syncOfflineQueue();

    const userSelect = document.getElementById('user-select');
    userSelect.addEventListener('change', (e) => {
        const val = e.target.value;
        localStorage.setItem('lastUser', val);
        Cookie.set('lastUser', val);
    });


    document.getElementById('show-summary').addEventListener('click', showDailySummary);
});

window.addEventListener('online', () => {
    showMessage("Jste zpět online! Odesílám čekající data...");
    syncOfflineQueue();
});

async function loadUsers() {
    try {
        const response = await fetch(`${API_BASE}?cmd=getPeopleList`);
        const data = await response.json();
        const select = document.getElementById('user-select');
        const savedUser = localStorage.getItem('lastUser') || Cookie.get('lastUser');

        Object.values(data).forEach(user => {
            const option = document.createElement('option');
            option.value = user.ID;
            option.textContent = user.name;
            if (savedUser && user.ID === savedUser) option.selected = true;
            select.appendChild(option);
        });
    } catch (err) {
        console.error("Chyba při načítání uživatelů", err);
    }
}

async function loadDrinks() {
    try {
        const response = await fetch(`${API_BASE}?cmd=getTypesList`);
        const data = await response.json();
        const container = document.getElementById('drink-list');
        container.innerHTML = '';

        Object.values(data).forEach(drink => {
            selectedCounts[drink.typ] = 0;
            const safeId = btoa(drink.typ).replace(/=/g, ""); 

            const item = document.createElement('div');
            item.className = 'drink-item';
            item.innerHTML = `
                <span class="drink-name">${drink.typ}</span>
                <div class="controls">
                    <button class="btn-circle" onclick="window.changeCount('${drink.typ}', -1)">−</button>
                    <span class="count" id="cnt-${safeId}">0</span>
                    <button class="btn-circle" onclick="window.changeCount('${drink.typ}', 1)">+</button>
                </div>
            `;
            container.appendChild(item);
        });
    } catch (err) {
        document.getElementById('drink-list').innerHTML = "Chyba načítání (jste offline?).";
    }
}

function showMessage(text, isError = false) {
    const msgBox = document.getElementById('status-message');
    msgBox.textContent = text;
    msgBox.className = 'status-message ' + (isError ? 'status-error' : 'status-success');
    msgBox.style.display = 'block';
    setTimeout(() => { msgBox.style.display = 'none'; }, 3000);
}

document.getElementById('send-data').addEventListener('click', async () => {
    const userId = document.getElementById('user-select').value;
    
    if (!userId) {
        showMessage("Vyberte uživatele.", true);
        return;
    }

    const totalDrinks = Object.values(selectedCounts).reduce((sum, count) => sum + count, 0);
    if (totalDrinks === 0) {
        showMessage("Nevybrali jste žádné pití.", true);
        return;
    }

    const drinksArray = Object.keys(selectedCounts)
        .filter(name => selectedCounts[name] > 0)
        .map(name => ({
            type: name,
            value: selectedCounts[name]
        }));

    const payload = {
        user: userId,
        drinks: drinksArray
    };

    if (!navigator.onLine) {
        saveToQueue(payload);
        updateDailySummary(payload);
        showMessage("Jste offline. Uloženo do telefonu.", true);
        resetCounts();
        return;
    }

    try {
        const response = await fetch(`${API_BASE}?cmd=saveDrinks`, {
            method: 'POST',
            body: JSON.stringify(payload)
        });

        if (response.ok) {
            showMessage("Posláno.");
            updateDailySummary(payload);
            resetCounts();
        } else {

            saveToQueue(payload);
            updateDailySummary(payload);
            showMessage("Chyba API. Uloženo do telefonu.", true);
            resetCounts();
        }
    } catch (err) {

        saveToQueue(payload);
        updateDailySummary(payload);
        showMessage("Chyba sítě. Uloženo do telefonu.", true);
        resetCounts();
    }
});

function resetCounts() {
    Object.keys(selectedCounts).forEach(name => {
        selectedCounts[name] = 0;
        const safeId = btoa(name).replace(/=/g, "");
        const el = document.getElementById(`cnt-${safeId}`);
        if (el) el.innerText = "0";
    });
}

function saveToQueue(payload) {
    let queue = JSON.parse(localStorage.getItem('offlineQueue') || "[]");
    queue.push(payload);
    localStorage.setItem('offlineQueue', JSON.stringify(queue));
}

async function syncOfflineQueue() {
    if (!navigator.onLine) return;
    
    let queue = JSON.parse(localStorage.getItem('offlineQueue') || "[]");
    if (queue.length === 0) return;

    await new Promise(resolve => setTimeout(resolve, 1000)); 

    let remainingQueue = [];

    for (let payload of queue) {
        try {
            const response = await fetch(`${API_BASE}?cmd=saveDrinks`, {
                method: 'POST',
                body: JSON.stringify(payload)
            });
            if (!response.ok) remainingQueue.push(payload);
        } catch (err) {
            remainingQueue.push(payload);
        }
    }

    localStorage.setItem('offlineQueue', JSON.stringify(remainingQueue));
    
    if (remainingQueue.length === 0) {
        showMessage("Offline data byla úspěšně odeslána.");
    }
}

function updateDailySummary(payload) {
    const today = new Date().toISOString().split('T')[0];
    let summary = JSON.parse(localStorage.getItem('dailySummary') || "{}");
    
    if (summary.date !== today) {
        summary = { date: today, drinks: {} };
    }

    payload.drinks.forEach(d => {
        if (!summary.drinks[d.type]) summary.drinks[d.type] = 0;
        summary.drinks[d.type] += d.value;
    });

    localStorage.setItem('dailySummary', JSON.stringify(summary));
}

function showDailySummary() {
    const today = new Date().toISOString().split('T')[0];
    let summary = JSON.parse(localStorage.getItem('dailySummary') || "{}");

    if (summary.date !== today || Object.keys(summary.drinks || {}).length === 0) {
        alert("Dnes jste zatím nic nezaznamenali.");
        return;
    }

    let text = "Váš dnešní přehled:\n\n";
    for (let [drink, count] of Object.entries(summary.drinks)) {
        text += `• ${drink}: ${count}x\n`;
    }

    alert(text);
}