// Optional features never fetch scripts until the corresponding reader action.
(function () {
    const features = window.siteFeatures;
    const scripts = new Map();

    features.loadScript = function (url, isReady) {
        if (isReady()) return Promise.resolve();
        if (scripts.has(url)) return scripts.get(url);

        const promise = new Promise((resolve, reject) => {
            const script = document.createElement('script');
            let settled = false;
            const finish = error => {
                if (settled) return;
                settled = true;
                clearTimeout(timeout);
                script.onload = script.onerror = null;
                if (error) {
                    scripts.delete(url);
                    script.remove();
                    reject(error);
                } else {
                    resolve();
                }
            };
            const timeout = setTimeout(() => finish(new Error('Script load timed out: ' + url)), 15000);
            script.src = url;
            script.async = true;
            script.onload = () => finish(isReady() ? null : new Error('Script unavailable after load: ' + url));
            script.onerror = () => finish(new Error('Failed to load script: ' + url));
            document.head.appendChild(script);
        });
        scripts.set(url, promise);
        return promise;
    };

    features.openSearch = async function () {
        try {
            await features.loadScript(features.searchScript, () => typeof window.initSearch === 'function');
            await window.initSearch();
        } catch (error) {
            console.error('Search unavailable:', error);
            const results = document.getElementById('search-results');
            if (results) {
                results.textContent = 'تعذر تحميل بيانات البحث. حاول فتح البحث مرة أخرى.';
                results.classList.remove('hidden');
            }
        }
    };

    // Preserve the live inline handler used by all three single-page templates.
    window.downloadAsImage = async function (selectorOrEl, filename, button) {
        if (button && button.disabled) return;
        const originalContent = button ? button.innerHTML : '';
        if (button) {
            button.disabled = true;
            button.innerHTML = '<i data-lucide="loader" class="w-4 h-4 animate-spin"></i>';
            if (window.lucide) lucide.createIcons({ root: button });
        }
        try {
            await features.loadScript(features.screenshotScript, () => typeof window.captureWritingAsImage === 'function');
            await features.loadScript(features.captureScript, () => typeof window.html2canvas === 'function');
            await window.captureWritingAsImage(selectorOrEl, filename);
        } catch (error) {
            console.error('Capture unavailable:', error);
            alert('تعذر تحميل أداة التصوير. يرجى المحاولة مرة أخرى.');
        } finally {
            if (button) {
                button.innerHTML = originalContent;
                button.disabled = false;
                if (window.lucide) lucide.createIcons({ root: button });
            }
        }
    };
})();
