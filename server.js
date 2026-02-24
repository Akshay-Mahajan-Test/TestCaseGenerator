const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const cors = require('cors');
const Groq = require('groq-sdk');
const ExcelJS = require('exceljs');
const pdfParse = require('pdf-parse');
const mammoth = require('mammoth');
const { v4: uuidv4 } = require('uuid');

const app = express();
const PORT = 3000;

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Ensure uploads directory exists
const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
}

// Multer configuration for file uploads
const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, uploadsDir),
    filename: (req, file, cb) => cb(null, `${Date.now()}-${file.originalname}`)
});

const upload = multer({
    storage,
    limits: { fileSize: 20 * 1024 * 1024 }, // 20MB limit
    fileFilter: (req, file, cb) => {
        const allowed = [
            'application/pdf',
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            'image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/webp',
            'text/plain'
        ];
        if (allowed.includes(file.mimetype)) {
            cb(null, true);
        } else {
            cb(new Error(`File type ${file.mimetype} not supported`));
        }
    }
});

// In-memory session storage
const sessions = {};

function getSession(sessionId) {
    if (!sessions[sessionId]) {
        sessions[sessionId] = {
            apiKey: '',
            workbook: new ExcelJS.Workbook(),
            sheets: []
        };
    }
    return sessions[sessionId];
}

// ===== API ROUTES =====

// Save settings (Groq API Key)
app.post('/api/settings', (req, res) => {
    const { sessionId, apiKey } = req.body;
    if (!apiKey) {
        return res.status(400).json({ error: 'API key is required' });
    }
    const session = getSession(sessionId);
    session.apiKey = apiKey;
    res.json({ success: true, message: 'Settings saved successfully' });
});

// Get current settings status
app.get('/api/settings/:sessionId', (req, res) => {
    const session = getSession(req.params.sessionId);
    res.json({
        hasApiKey: !!session.apiKey,
        apiKeyPreview: session.apiKey ? `${session.apiKey.substring(0, 8)}...` : ''
    });
});

// Generate test cases
app.post('/api/generate', upload.single('file'), async (req, res) => {
    try {
        const { sessionId, sheetName, textContent } = req.body;
        const file = req.file;

        if (!sessionId || !sheetName) {
            return res.status(400).json({ error: 'Session ID and Sheet Name are required' });
        }

        const session = getSession(sessionId);
        if (!session.apiKey) {
            return res.status(400).json({ error: 'Please configure your Groq API Key in Settings first' });
        }

        // Check if sheet name already exists
        if (session.sheets.includes(sheetName)) {
            return res.status(400).json({ error: `Sheet "${sheetName}" already exists. Please use a different name.` });
        }

        if (!file && !textContent) {
            return res.status(400).json({ error: 'Please provide a file or text content' });
        }

        // Extract content from the file/text
        let requirementContent = '';
        let isImage = false;
        let imageBase64 = '';

        if (textContent && !file) {
            requirementContent = textContent;
        } else if (file) {
            const filePath = file.path;
            const mimeType = file.mimetype;

            if (mimeType === 'application/pdf') {
                const dataBuffer = fs.readFileSync(filePath);
                const pdfData = await pdfParse(dataBuffer);
                requirementContent = pdfData.text;
            } else if (mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
                const result = await mammoth.extractRawText({ path: filePath });
                requirementContent = result.value;
            } else if (mimeType.startsWith('image/')) {
                isImage = true;
                const imageBuffer = fs.readFileSync(filePath);
                imageBase64 = imageBuffer.toString('base64');
            } else if (mimeType === 'text/plain') {
                requirementContent = fs.readFileSync(filePath, 'utf-8');
            }

            // Clean up uploaded file
            fs.unlinkSync(filePath);
        }

        // Call Groq API to generate test cases
        const groq = new Groq({ apiKey: session.apiKey });

        const systemPrompt = `You are an expert QA engineer and test case designer. Your job is to analyze software requirements and generate comprehensive test cases.

For each requirement, generate test cases that cover:
- **Positive** scenarios (happy path, valid inputs)
- **Negative** scenarios (invalid inputs, error handling)
- **Edge Cases** (boundary values, extreme conditions, unusual scenarios)

Return your response as a JSON array of test cases with this exact structure:
[
  {
    "testCaseId": "TC_001",
    "title": "Short descriptive title",
    "description": "Detailed description of what is being tested",
    "steps": "Step 1: ... \\nStep 2: ... \\nStep 3: ...",
    "expectedResult": "What should happen when steps are followed",
    "status": "Positive" | "Negative" | "Edge Case"
  }
]

IMPORTANT:
- Generate at least 8-15 test cases per requirement
- Number test cases sequentially (TC_001, TC_002, etc.)
- Make steps detailed and actionable
- Include a good mix of Positive, Negative, and Edge Case scenarios
- Return ONLY valid JSON, no markdown, no code blocks, no additional text`;

        let testCases;

        if (isImage) {
            // Use vision model for images
            const completion = await groq.chat.completions.create({
                model: 'llama-3.2-90b-vision-preview',
                messages: [
                    { role: 'system', content: systemPrompt },
                    {
                        role: 'user',
                        content: [
                            {
                                type: 'text',
                                text: 'Analyze this requirement screenshot/image and generate comprehensive test cases. Extract all requirement details from the image and create test cases accordingly.'
                            },
                            {
                                type: 'image_url',
                                image_url: {
                                    url: `data:${file.mimetype};base64,${imageBase64}`
                                }
                            }
                        ]
                    }
                ],
                temperature: 0.3,
                max_tokens: 4096,
                response_format: { type: 'json_object' }
            });

            const responseText = completion.choices[0].message.content;
            testCases = parseTestCases(responseText);
        } else {
            // Use text model for documents/text
            const completion = await groq.chat.completions.create({
                model: 'llama-3.3-70b-versatile',
                messages: [
                    { role: 'system', content: systemPrompt },
                    {
                        role: 'user',
                        content: `Analyze the following software requirement and generate comprehensive test cases:\n\n---\n${requirementContent}\n---`
                    }
                ],
                temperature: 0.3,
                max_tokens: 4096,
                response_format: { type: 'json_object' }
            });

            const responseText = completion.choices[0].message.content;
            testCases = parseTestCases(responseText);
        }

        if (!testCases || testCases.length === 0) {
            return res.status(500).json({ error: 'Failed to generate test cases. Please try again.' });
        }

        // Add sheet to workbook
        const worksheet = session.workbook.addWorksheet(sheetName);

        // Style the header row
        worksheet.columns = [
            { header: 'Test Case ID', key: 'testCaseId', width: 15 },
            { header: 'Title', key: 'title', width: 35 },
            { header: 'Description', key: 'description', width: 45 },
            { header: 'Steps', key: 'steps', width: 50 },
            { header: 'Expected Result', key: 'expectedResult', width: 45 },
            { header: 'Status', key: 'status', width: 15 }
        ];

        // Style header row
        const headerRow = worksheet.getRow(1);
        headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
        headerRow.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FF2D3748' }
        };
        headerRow.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
        headerRow.height = 30;

        // Add data rows
        testCases.forEach((tc, index) => {
            const row = worksheet.addRow({
                testCaseId: tc.testCaseId || `TC_${String(index + 1).padStart(3, '0')}`,
                title: tc.title || '',
                description: tc.description || '',
                steps: tc.steps || '',
                expectedResult: tc.expectedResult || '',
                status: tc.status || ''
            });

            row.alignment = { vertical: 'top', wrapText: true };
            row.height = 60;

            // Color-code status column
            const statusCell = row.getCell(6);
            if (tc.status === 'Positive') {
                statusCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6FFE6' } };
                statusCell.font = { color: { argb: 'FF276749' }, bold: true };
            } else if (tc.status === 'Negative') {
                statusCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFE6E6' } };
                statusCell.font = { color: { argb: 'FF9B2C2C' }, bold: true };
            } else if (tc.status === 'Edge Case') {
                statusCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF3E0' } };
                statusCell.font = { color: { argb: 'FF9C4221' }, bold: true };
            }

            // Alternate row colors
            if (index % 2 === 0) {
                for (let col = 1; col <= 5; col++) {
                    row.getCell(col).fill = {
                        type: 'pattern', pattern: 'solid',
                        fgColor: { argb: 'FFF7FAFC' }
                    };
                }
            }
        });

        // Add borders
        worksheet.eachRow({ includeEmpty: false }, (row) => {
            row.eachCell({ includeEmpty: false }, (cell) => {
                cell.border = {
                    top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
                    left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
                    bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
                    right: { style: 'thin', color: { argb: 'FFE2E8F0' } }
                };
            });
        });

        // Auto-filter
        worksheet.autoFilter = { from: 'A1', to: 'F1' };

        session.sheets.push(sheetName);

        res.json({
            success: true,
            sheetName,
            testCaseCount: testCases.length,
            totalSheets: session.sheets.length,
            sheets: session.sheets,
            testCases: testCases
        });

    } catch (error) {
        console.error('Error generating test cases:', error);
        res.status(500).json({
            error: error.message || 'An error occurred while generating test cases'
        });
    }
});

// Get list of generated sheets
app.get('/api/sheets/:sessionId', (req, res) => {
    const session = getSession(req.params.sessionId);
    res.json({ sheets: session.sheets });
});

// Download the Excel file
app.get('/api/download/:sessionId', async (req, res) => {
    try {
        const session = getSession(req.params.sessionId);
        if (session.sheets.length === 0) {
            return res.status(400).json({ error: 'No test cases generated yet' });
        }

        const fileName = `TestCases_${new Date().toISOString().slice(0, 10)}.xlsx`;
        const filePath = path.join(uploadsDir, fileName);

        await session.workbook.xlsx.writeFile(filePath);

        res.download(filePath, fileName, (err) => {
            // Clean up temp file after download
            if (fs.existsSync(filePath)) {
                fs.unlinkSync(filePath);
            }
            if (err) {
                console.error('Download error:', err);
            }
        });
    } catch (error) {
        console.error('Download error:', error);
        res.status(500).json({ error: 'Failed to generate download file' });
    }
});

// Reset session
app.delete('/api/reset/:sessionId', (req, res) => {
    const sessionId = req.params.sessionId;
    if (sessions[sessionId]) {
        sessions[sessionId].workbook = new ExcelJS.Workbook();
        sessions[sessionId].sheets = [];
    }
    res.json({ success: true, message: 'Session reset successfully' });
});

// Helper: Parse test cases from Groq response
function parseTestCases(responseText) {
    try {
        let parsed = JSON.parse(responseText);

        // Handle various response formats from Groq
        if (Array.isArray(parsed)) {
            return parsed;
        }

        // If it's an object, look for an array property
        if (typeof parsed === 'object') {
            const keys = Object.keys(parsed);
            for (const key of keys) {
                if (Array.isArray(parsed[key])) {
                    return parsed[key];
                }
            }
        }

        return [];
    } catch (e) {
        // Try to extract JSON array from the response
        const match = responseText.match(/\[[\s\S]*\]/);
        if (match) {
            try {
                return JSON.parse(match[0]);
            } catch (e2) {
                console.error('Failed to parse test cases:', e2);
                return [];
            }
        }
        console.error('Failed to parse test cases:', e);
        return [];
    }
}

// Start server
app.listen(PORT, () => {
    console.log(`✅ Test Case Generator running at http://localhost:${PORT}`);
});
