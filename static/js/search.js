// Search owns its index and input listener; main.js owns opening/closing the modal.
(function () {
    // A timed-out script can still arrive after a retry in some browsers.
    if (typeof window.initSearch === 'function') return;
    let fuse;
    let pending;
    let listening = false;
    const types = new Map([
        ['poetry', ['قصيدة', 'feather', 'var(--gold-antique)']],
        ['quotes', ['قطوف', 'quote', 'var(--teal-400)']],
        ['thoughts', ['خاطرة', 'lightbulb', 'var(--violet-500)']]
    ]);

    function message(results, text) {
        results.textContent = text;
        results.classList.remove('hidden');
    }

    function render(input, results) {
        const query = input.value.trim();
        results.replaceChildren();
        results.classList.toggle('hidden', !query);
        if (!query || !fuse) return;

        fuse.search(query).slice(0, 8).forEach(({ item: page }) => {
            if (!page || typeof page.permalink !== 'string') return;
            let url;
            try { url = new URL(page.permalink, window.location.href); } catch { return; }
            if (url.protocol !== 'https:' && url.protocol !== 'http:') return;

            const [label, icon, color] = types.get(page.section) || types.get(page.type) || ['', 'search', 'var(--gold-antique)'];
            const link = document.createElement('a');
            link.href = url.href;
            link.className = 'block p-4 border-b hover:bg-gold-antique/5 transition-colors group';
            link.style.borderColor = 'rgba(197,160,89,0.1)';
            link.style.textDecoration = 'none';
            const meta = document.createElement('div');
            meta.className = 'flex items-center gap-3 mb-1';
            const badge = document.createElement('span');
            badge.className = 'p-1.5 rounded-lg flex items-center justify-center bg-opacity-10';
            badge.style.color = color;
            const glyph = document.createElement('i');
            glyph.setAttribute('data-lucide', icon);
            glyph.className = 'w-3 h-3';
            badge.appendChild(glyph);
            const category = document.createElement('span');
            category.className = 'text-xs font-ibm font-bold';
            category.style.color = color;
            category.style.opacity = '0.9';
            category.textContent = label;
            meta.append(badge, category);
            const title = document.createElement('h4');
            title.className = 'font-reem font-bold text-base mb-1 group-hover:text-gold-antique transition-colors';
            title.style.color = 'var(--text-offwhite)';
            title.textContent = typeof page.title === 'string' ? page.title : '';
            const summary = document.createElement('p');
            summary.className = 'font-ibm text-xs line-clamp-2 leading-relaxed';
            summary.style.color = 'var(--text-muted)';
            summary.textContent = typeof page.summary === 'string' && page.summary ? page.summary : (typeof page.content === 'string' ? page.content.substring(0, 100) + '...' : '');
            link.append(meta, title, summary);
            results.appendChild(link);
        });
        if (!results.children.length) message(results, 'لا توجد نتائج مطابقة لبحثك.');
        if (window.lucide) lucide.createIcons({ root: results });
    }

    window.initSearch = function () {
        const input = document.getElementById('search-input');
        const results = document.getElementById('search-results');
        if (!input || !results) return Promise.resolve();
        if (!listening) {
            input.addEventListener('input', () => { window.initSearch().catch(() => {}); });
            listening = true;
        }
        if (fuse) {
            render(input, results);
            return Promise.resolve();
        }
        if (pending) return pending;
        pending = (async () => {
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 15000);
            try {
                await window.siteFeatures.loadScript(window.siteFeatures.fuseScript, () => typeof window.Fuse === 'function');
                const response = await fetch(window.searchIndexUrl, { signal: controller.signal });
                if (!response.ok) throw new Error('Search index HTTP ' + response.status);
                const data = await response.json();
                if (!Array.isArray(data)) throw new Error('Search index must be an array');
                fuse = new Fuse(data, {
                    keys: ['title', 'content', 'summary'],
                    threshold: 0.4,
                    ignoreLocation: true,
                    useExtendedSearch: true
                });
                render(input, results);
            } catch (error) {
                message(results, 'تعذر تحميل بيانات البحث. حاول مرة أخرى.');
                throw error;
            } finally {
                clearTimeout(timeout);
                pending = null;
            }
        })();
        return pending;
    };
})();
