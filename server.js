// =======================================================
//  NODE.JS PHONEPE PAYMENT BACKEND
// =======================================================
const express = require('express');
const axios = require('axios');
const crypto = require('crypto');
const cors = require('cors');
const uniqid = require('uniqid');
require('dotenv').config();

const app = express();
app.use(express.json());
app.use(cors()); // For development. In production, restrict this to your domain.

// Env variables from .env file
const MERCHANT_ID = process.env.PHONEPE_MERCHANT_ID;
const SALT_KEY = process.env.PHONEPE_SALT_KEY;
const SALT_INDEX = process.env.PHONEPE_SALT_INDEX;
const APP_URL = process.env.APP_URL;

// PhonePe API Endpoints
const PHONEPE_HOST_URL = "https://api.phonepe.com/pg/v1";
const PAY_ENDPOINT = "/pay";
const STATUS_ENDPOINT = "/status";

// =======================================================
//  ENDPOINT 1: Initiate Payment (/api/pay)
// =======================================================
app.post('/api/pay', async (req, res) => {
    try {
        const { amount, mobile, name } = req.body;
        
        // Create a unique transaction ID
        const merchantTransactionId = uniqid('TXN-');
        const amountInPaise = Math.round(amount * 100);

        // Data payload for PhonePe
        const data = {
            merchantId: MERCHANT_ID,
            merchantTransactionId: merchantTransactionId,
            merchantUserId: "MUID-" + uniqid(),
            amount: amountInPaise,
            redirectUrl: `${APP_URL}/pages/payment-status?txId=${merchantTransactionId}`,
            redirectMode: "REDIRECT",
            callbackUrl: `${APP_URL}/api/callback`, // Server-to-server callback
            mobileNumber: mobile,
            paymentInstrument: {
                type: "PAY_PAGE"
            }
        };

        // 1. Convert payload to Base64
        const base64Payload = Buffer.from(JSON.stringify(data)).toString('base64');

        // 2. Create the X-VERIFY signature
        const stringToHash = base64Payload + PAY_ENDPOINT + SALT_KEY;
        const sha256 = crypto.createHash('sha256').update(stringToHash).digest('hex');
        const xVerify = sha256 + "###" + SALT_INDEX;

        // 3. Make the API request to PhonePe
        const response = await axios.post(`${PHONEPE_HOST_URL}${PAY_ENDPOINT}`, 
            { request: base64Payload },
            {
                headers: {
                    'Content-Type': 'application/json',
                    'X-VERIFY': xVerify
                }
            }
        );

        // 4. Send the redirect URL back to the frontend
        const redirectUrl = response.data.data.instrumentResponse.redirectInfo.url;
        res.json({ success: true, redirectUrl: redirectUrl });

    } catch (error) {
        // Log detailed error information
        console.error("Error in /api/pay:", error.response ? error.response.data : error.message);
        res.status(500).json({ 
            success: false, 
            message: "Payment initiation failed. Check server logs for details." 
        });
    }
});

// =======================================================
//  ENDPOINT 2: Check Payment Status (/api/check-status)
// =======================================================
app.get('/api/check-status', async (req, res) => {
    try {
        const { txId } = req.query;

        if (!txId) {
            return res.status(400).json({ success: false, message: "Transaction ID is required" });
        }

        // 1. Create the X-VERIFY signature for status check
        const stringToHash = `${STATUS_ENDPOINT}/${MERCHANT_ID}/${txId}` + SALT_KEY;
        const sha256 = crypto.createHash('sha256').update(stringToHash).digest('hex');
        const xVerify = sha256 + "###" + SALT_INDEX;

        // 2. Make the API request to PhonePe
        const response = await axios.get(
            `${PHONEPE_HOST_URL}${STATUS_ENDPOINT}/${MERCHANT_ID}/${txId}`,
            {
                headers: {
                    'Content-Type': 'application/json',
                    'X-VERIFY': xVerify,
                    'X-MERCHANT-ID': MERCHANT_ID
                }
            }
        );

        // 3. Send the verified status back to the frontend
        res.json(response.data);

    } catch (error) {
        console.error("Error in /api/check-status:", error.response ? error.response.data : error.message);
        res.status(500).json({ success: false, message: "Failed to check payment status." });
    }
});

// =======================================================
//  ENDPOINT 3: Server-to-Server Callback
// =======================================================
app.post('/api/callback', (req, res) => {
    try {
        const xVerify = req.headers['x-verify'];
        const base64Payload = req.body.response;

        // Verify the signature
        const stringToHash = base64Payload + SALT_KEY;
        const sha256 = crypto.createHash('sha256').update(stringToHash).digest('hex');
        const calculatedVerify = sha256 + "###" + SALT_INDEX;

        if (xVerify !== calculatedVerify) {
            console.error("Callback signature mismatch!");
            return res.status(401).send(); // Unauthorized
        }

        // Decode the payload and log it
        const payload = JSON.parse(Buffer.from(base64Payload, 'base64').toString());
        console.log("Received S2S Callback:", payload);

        // Here, you would typically update your database or Google Sheet
        // based on the final payment status.
        if (payload.success && payload.code === 'PAYMENT_SUCCESS') {
            console.log(`✅ SUCCESSFUL S2S Payment for Txn ID: ${payload.data.merchantTransactionId}`);
        } else {
            console.log(`❌ FAILED S2S Payment for Txn ID: ${payload.data.merchantTransactionId}. Reason: ${payload.message}`);
        }
        
        // Acknowledge receipt to PhonePe
        res.status(200).send();
    } catch (error) {
        console.error("Error processing S2S callback:", error.message);
        res.status(500).send();
    }
});


// Start the server
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log(`Server is running on port ${PORT}`);
});

