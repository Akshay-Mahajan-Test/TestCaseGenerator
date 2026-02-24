// ===========================
// App State & Config
// ===========================
const state = {
    sessionId: getOrCreateSessionId(),
    selectedFile: null,
    sheets: [],
    sheetTestCases: {} // Store test cases per sheet for preview
};

function getOrCreateSessionId() {
    let id = localStorage.getItem('tcg_session_id');
    if (!id) {
        id = crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);
        localStorage.setItem('tcg_session_id', id);
    }
    return id;
}

// ===========================
// DOM Elements
// ===========================
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

const els = {
    settingsBtn: $('#settingsBtn'),
    settingsModal: $('#settingsModal'),
    modalClose: $('#modalClose'),
    apiKeyInput: $('#apiKeyInput'),
    toggleApiKey: $('#toggleApiKey'),
    saveSettingsBtn: $('#saveSettingsBtn'),
    apiStatus: $('#apiStatus'),
    apiStatusText: $('#apiStatusText'),
    uploadArea: $('#uploadArea'),
    uploadContent: $('#uploadContent'),
    filePreview: $('#filePreview'),
    fileInput: $('#fileInput'),
    fileName: $('#fileName'),
    fileSize: $('#fileSize'),
    fileIcon: $('#fileIcon'),
    fileRemove: $('#fileRemove'),
    textInput: $('#textInput'),
    sheetName: $('#sheetName'),
    generateBtn: $('#generateBtn'),
    sheetList: $('#sheetList'),
    emptyState: $('#emptyState'),
    downloadBtn: $('#downloadBtn'),
    resetBtn: $('#resetBtn'),
    testCasePreview: $('#testCasePreview'),
    previewTitle: $('#previewTitle'),
    previewBody: $('#previewBody'),
    closePreview: $('#closePreview'),
    toastContainer: $('#toastContainer')
};

// ===========================
// Initialization
// ===========================
document.addEventListener('DOMContentLoaded', () => {
    initEventListeners();
    loadSavedApiKey();
    loadSheets();
});

function initEventListeners() {
    // Settings modal
    els.settingsBtn.addEventListener('click', () => openModal());
    els.modalClose.addEventListener('click', () => closeModal());
    els.settingsModal.addEventListener('click', (e) => {
        if (e.target === els.settingsModal) closeModal();
    });
    els.toggleApiKey.addEventListener('click', toggleApiKeyVisibility);
    els.saveSettingsBtn.addEventListener('click', saveSettings);

    // File upload
    els.uploadArea.addEventListener('click', (e) => {
        if (!e.target.closest('.file-remove')) {
            els.fileInput.click();
        }
    });
    els.fileInput.addEventListener('change', handleFileSelect);
    els.fileRemove.addEventListener('click', (e) => {
        e.stopPropagation();
        removeFile();
    });

    // Drag & drop
    els.uploadArea.addEventListener('dragover', (e) => {
        e.preventDefault();
        els.uploadArea.classList.add('drag-over');
    });
    els.uploadArea.addEventListener('dragleave', () => {
        els.uploadArea.classList.remove('drag-over');
    });
    els.uploadArea.addEventListener('drop', (e) => {
        e.preventDefault();
        els.uploadArea.classList.remove('drag-over');
        if (e.dataTransfer.files.length > 0) {
            handleFile(e.dataTransfer.files[0]);
        }
    });

    // Generate
    els.generateBtn.addEventListener('click', generateTestCases);

    // Download
    els.downloadBtn.addEventListener('click', downloadExcel);

    // Reset
    els.resetBtn.addEventListener('click', resetSession);

    // Close preview
    els.closePreview.addEventListener('click', () => {
        els.testCasePreview.style.display = 'none';
    });

    // Keyboard shortcuts
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            closeModal();
            els.testCasePreview.style.display = 'none';
        }
    });
}

// ===========================
// Settings
// ===========================
function openModal() {
    els.settingsModal.classList.add('active');
}

function closeModal() {
    els.settingsModal.classList.remove('active');
}

function toggleApiKeyVisibility() {
    const input = els.apiKeyInput;
    input.type = input.type === 'password' ? 'text' : 'password';
}

function loadSavedApiKey() {
    const savedKey = localStorage.getItem('tcg_api_key');
    if (savedKey) {
        els.apiKeyInput.value = savedKey;
        // Auto-save to backend
        fetch('/api/settings', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sessionId: state.sessionId, apiKey: savedKey })
        });
    }
}

async function saveSettings() {
    const apiKey = els.apiKeyInput.value.trim();
    if (!apiKey) {
        showToast('Please enter your Groq API key', 'error');
        return;
    }

    try {
        const response = await fetch('/api/settings', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sessionId: state.sessionId, apiKey })
        });

        const data = await response.json();
        if (data.success) {
            localStorage.setItem('tcg_api_key', apiKey);
            showApiStatus('API key saved successfully', 'success');
            showToast('Settings saved successfully!', 'success');
            setTimeout(() => closeModal(), 1500);
        } else {
            showApiStatus(data.error, 'error');
        }
    } catch (error) {
        showApiStatus('Failed to save settings', 'error');
    }
}

function showApiStatus(message, type) {
    els.apiStatus.style.display = 'flex';
    els.apiStatus.className = `api-status ${type}`;
    els.apiStatusText.textContent = message;
}

// ===========================
// File Handling
// ===========================
function handleFileSelect(e) {
    if (e.target.files.length > 0) {
        handleFile(e.target.files[0]);
    }
}

function handleFile(file) {
    const allowedTypes = [
        'application/pdf',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/webp',
        'text/plain'
    ];

    if (!allowedTypes.includes(file.type)) {
        showToast('Unsupported file type. Please use PDF, Word, Image, or Text files.', 'error');
        return;
    }

    if (file.size > 20 * 1024 * 1024) {
        showToast('File too large. Maximum size is 20MB.', 'error');
        return;
    }

    state.selectedFile = file;

    // Update UI
    els.uploadContent.style.display = 'none';
    els.filePreview.style.display = 'block';
    els.fileName.textContent = file.name;
    els.fileSize.textContent = formatFileSize(file.size);
    els.fileIcon.textContent = getFileIcon(file.type);

    // Clear text input if file is selected
    els.textInput.value = '';
}

function removeFile() {
    state.selectedFile = null;
    els.fileInput.value = '';
    els.uploadContent.style.display = 'block';
    els.filePreview.style.display = 'none';
}

function getFileIcon(mimeType) {
    if (mimeType === 'application/pdf') return '📕';
    if (mimeType.includes('word')) return '📘';
    if (mimeType.startsWith('image/')) return '🖼️';
    if (mimeType === 'text/plain') return '📝';
    return '📄';
}

function formatFileSize(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// ===========================
// Generate Test Cases
// ===========================
async function generateTestCases() {
    const sheetName = els.sheetName.value.trim();
    const textContent = els.textInput.value.trim();
    const file = state.selectedFile;

    // Validation
    if (!sheetName) {
        showToast('Please enter a Sheet Name', 'error');
        els.sheetName.focus();
        return;
    }

    if (!file && !textContent) {
        showToast('Please upload a file or type your requirement', 'error');
        return;
    }

    // Check if API key is set
    const savedKey = localStorage.getItem('tcg_api_key');
    if (!savedKey) {
        showToast('Please configure your Groq API Key in Settings first', 'error');
        openModal();
        return;
    }

    // Show loading state
    setLoading(true);

    try {
        const formData = new FormData();
        formData.append('sessionId', state.sessionId);
        formData.append('sheetName', sheetName);

        if (file) {
            formData.append('file', file);
        } else {
            formData.append('textContent', textContent);
        }

        const response = await fetch('/api/generate', {
            method: 'POST',
            body: formData
        });

        const data = await response.json();

        if (data.success) {
            // Update state
            state.sheets = data.sheets;
            state.sheetTestCases[sheetName] = data.testCases;

            // Update UI
            updateSheetList();
            showTestCasePreview(sheetName, data.testCases);

            // Clear inputs
            els.sheetName.value = '';
            els.textInput.value = '';
            removeFile();

            showToast(`✅ Generated ${data.testCaseCount} test cases for "${sheetName}"`, 'success');
        } else {
            showToast(data.error || 'Failed to generate test cases', 'error');
        }
    } catch (error) {
        console.error('Error:', error);
        showToast('An error occurred. Please check your connection and try again.', 'error');
    } finally {
        setLoading(false);
    }
}

function setLoading(isLoading) {
    const btn = els.generateBtn;
    const btnContent = btn.querySelector('.btn-content');
    const btnLoading = btn.querySelector('.btn-loading');

    btn.disabled = isLoading;
    btnContent.style.display = isLoading ? 'none' : 'flex';
    btnLoading.style.display = isLoading ? 'flex' : 'none';
}

// ===========================
// Sheet List
// ===========================
async function loadSheets() {
    try {
        const response = await fetch(`/api/sheets/${state.sessionId}`);
        const data = await response.json();
        if (data.sheets && data.sheets.length > 0) {
            state.sheets = data.sheets;
            updateSheetList();
        }
    } catch (error) {
        // Silent fail on initial load
    }
}

function updateSheetList() {
    if (state.sheets.length === 0) {
        els.emptyState.style.display = 'flex';
        els.sheetList.style.display = 'none';
        els.downloadBtn.style.display = 'none';
        els.resetBtn.style.display = 'none';
        return;
    }

    els.emptyState.style.display = 'none';
    els.sheetList.style.display = 'flex';
    els.downloadBtn.style.display = 'flex';
    els.resetBtn.style.display = 'flex';

    els.sheetList.innerHTML = state.sheets.map((name, index) => `
        <div class="sheet-item" data-sheet="${name}" onclick="viewSheet('${name.replace(/'/g, "\\'")}')">
            <div class="sheet-number">${index + 1}</div>
            <div class="sheet-item-details">
                <span class="sheet-item-name">${escapeHtml(name)}</span>
                <span class="sheet-item-count">${state.sheetTestCases[name] ? state.sheetTestCases[name].length + ' test cases' : 'Click to view'}</span>
            </div>
            <span class="sheet-view-btn">View →</span>
        </div>
    `).join('');
}

// ===========================
// Test Case Preview
// ===========================
function viewSheet(sheetName) {
    if (state.sheetTestCases[sheetName]) {
        showTestCasePreview(sheetName, state.sheetTestCases[sheetName]);
    }
}

function showTestCasePreview(sheetName, testCases) {
    els.previewTitle.textContent = `📋 ${sheetName}`;
    els.testCasePreview.style.display = 'block';

    els.previewBody.innerHTML = testCases.map(tc => `
        <tr>
            <td><strong>${escapeHtml(tc.testCaseId || '')}</strong></td>
            <td>${escapeHtml(tc.title || '')}</td>
            <td>${escapeHtml(tc.description || '')}</td>
            <td>${escapeHtml(tc.steps || '').replace(/\\n/g, '<br>').replace(/\n/g, '<br>')}</td>
            <td>${escapeHtml(tc.expectedResult || '')}</td>
            <td><span class="status-badge ${getStatusClass(tc.status)}">${escapeHtml(tc.status || '')}</span></td>
        </tr>
    `).join('');

    // Scroll to preview
    els.testCasePreview.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function getStatusClass(status) {
    if (!status) return '';
    const s = status.toLowerCase();
    if (s === 'positive') return 'positive';
    if (s === 'negative') return 'negative';
    if (s.includes('edge')) return 'edge-case';
    return '';
}

// ===========================
// Download Excel
// ===========================
async function downloadExcel() {
    try {
        showToast('Preparing your Excel file...', 'info');
        const response = await fetch(`/api/download/${state.sessionId}`);

        if (!response.ok) {
            const err = await response.json();
            showToast(err.error || 'Download failed', 'error');
            return;
        }

        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `TestCases_${new Date().toISOString().slice(0, 10)}.xlsx`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        showToast('✅ Excel file downloaded successfully!', 'success');
    } catch (error) {
        console.error('Download error:', error);
        showToast('Failed to download file', 'error');
    }
}

// ===========================
// Reset Session
// ===========================
async function resetSession() {
    if (!confirm('Are you sure you want to clear all generated test cases? This cannot be undone.')) {
        return;
    }

    try {
        await fetch(`/api/reset/${state.sessionId}`, { method: 'DELETE' });
        state.sheets = [];
        state.sheetTestCases = {};
        updateSheetList();
        els.testCasePreview.style.display = 'none';
        showToast('Session reset successfully', 'info');
    } catch (error) {
        showToast('Failed to reset session', 'error');
    }
}

// ===========================
// Toast Notifications
// ===========================
function showToast(message, type = 'info') {
    const icons = {
        success: '✅',
        error: '❌',
        info: 'ℹ️'
    };

    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.innerHTML = `
        <span class="toast-icon">${icons[type] || icons.info}</span>
        <span class="toast-message">${message}</span>
        <button class="toast-close" onclick="this.parentElement.remove()">×</button>
    `;

    els.toastContainer.appendChild(toast);

    // Auto-remove after 5 seconds
    setTimeout(() => {
        if (toast.parentElement) {
            toast.style.animation = 'slideOutRight 0.3s ease forwards';
            setTimeout(() => toast.remove(), 300);
        }
    }, 5000);
}

// ===========================
// Utilities
// ===========================
function escapeHtml(str) {
    if (!str) return '';
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
}
