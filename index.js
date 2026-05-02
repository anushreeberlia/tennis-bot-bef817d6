const express = require('express');
const cors = require('cors');
const fs = require('fs').promises;
const cron = require('node-cron');
const axios = require('axios');
const cheerio = require('cheerio');
const { Expo } = require('expo-server-sdk');

const app = express();
const PORT = process.env.PORT || 3000;
const DB_PATH = process.env.DB_PATH || '/data/tennis-data.json';

let expo = new Expo();

app.use(cors());
app.use(express.json());

// In-memory storage for push tokens
let pushTokens = new Set();

// Request logging middleware
app.use((req, res, next) => {
  console.log(`${new Date().toISOString()} ${req.method} ${req.url}`);
  next();
});

// Initialize data file
async function initDB() {
  try {
    await fs.access(DB_PATH);
  } catch {
    const initialData = {
      logs: [],
      availabilities: [],
      lastCheck: null
    };
    await fs.writeFile(DB_PATH, JSON.stringify(initialData, null, 2));
    console.log('Initialized database file');
  }
}

// Read data from file
async function readData() {
  try {
    const data = await fs.readFile(DB_PATH, 'utf8');
    return JSON.parse(data);
  } catch (error) {
    console.error('Error reading data:', error);
    return { logs: [], availabilities: [], lastCheck: null };
  }
}

// Write data to file
async function writeData(data) {
  try {
    await fs.writeFile(DB_PATH, JSON.stringify(data, null, 2));
  } catch (error) {
    console.error('Error writing data:', error);
  }
}

// Mock function to check court availability (since we can't access the actual API)
async function checkCourtAvailability() {
  try {
    // Simulate checking Joe DiMaggio courts
    const currentTime = new Date();
    const dayOfWeek = currentTime.getDay(); // 0 = Sunday, 5 = Friday
    const hour = currentTime.getHours();
    
    // Simulate some availability data
    const mockAvailability = {
      courtId: 'joe-dimaggio-1',
      courtName: 'Joe DiMaggio Court 1',
      date: currentTime.toISOString().split('T')[0],
      timeSlots: [
        { time: '17:00', available: Math.random() > 0.7 },
        { time: '18:00', available: Math.random() > 0.6 },
        { time: '19:00', available: Math.random() > 0.8 },
        { time: '20:00', available: Math.random() > 0.5 }
      ],
      timestamp: currentTime.toISOString()
    };
    
    const data = await readData();
    data.availabilities.push(mockAvailability);
    data.lastCheck = currentTime.toISOString();
    
    // Keep only last 50 availability checks
    if (data.availabilities.length > 50) {
      data.availabilities = data.availabilities.slice(-50);
    }
    
    // Log the check
    const logEntry = {
      id: Date.now().toString(),
      timestamp: currentTime.toISOString(),
      action: 'AVAILABILITY_CHECK',
      message: `Checked Joe DiMaggio courts - ${mockAvailability.timeSlots.filter(slot => slot.available).length} slots available`,
      data: mockAvailability
    };
    
    data.logs.unshift(logEntry);
    
    // Keep only last 100 logs
    if (data.logs.length > 100) {
      data.logs = data.logs.slice(0, 100);
    }
    
    await writeData(data);
    
    // Send notifications on Fridays after 5 PM if courts are available
    if (dayOfWeek === 5 && hour >= 17) {
      const availableSlots = mockAvailability.timeSlots.filter(slot => slot.available);
      if (availableSlots.length > 0) {
        await sendPushNotifications(
          `🎾 Courts Available!`,
          `${availableSlots.length} time slots now available at Joe DiMaggio courts`
        );
        
        // Log notification sent
        const notifLog = {
          id: (Date.now() + 1).toString(),
          timestamp: currentTime.toISOString(),
          action: 'NOTIFICATION_SENT',
          message: `Push notification sent for ${availableSlots.length} available slots`,
          data: { availableSlots }
        };
        
        data.logs.unshift(notifLog);
        await writeData(data);
      }
    }
    
    return mockAvailability;
    
  } catch (error) {
    console.error('Error checking court availability:', error);
    
    const data = await readData();
    const errorLog = {
      id: Date.now().toString(),
      timestamp: new Date().toISOString(),
      action: 'ERROR',
      message: `Failed to check court availability: ${error.message}`,
      data: null
    };
    
    data.logs.unshift(errorLog);
    await writeData(data);
    
    throw error;
  }
}

// Send push notifications
async function sendPushNotifications(title, body) {
  if (pushTokens.size === 0) return;
  
  let messages = [];
  for (let pushToken of pushTokens) {
    if (!Expo.isExpoPushToken(pushToken)) {
      console.error(`Push token ${pushToken} is not a valid Expo push token`);
      continue;
    }
    
    messages.push({
      to: pushToken,
      sound: 'default',
      title: title,
      body: body,
      data: { type: 'court_availability' },
    });
  }
  
  if (messages.length > 0) {
    try {
      await expo.sendPushNotificationsAsync(messages);
      console.log(`Sent ${messages.length} push notifications`);
    } catch (error) {
      console.error('Error sending push notifications:', error);
    }
  }
}

// Health check
app.get('/', (req, res) => {
  res.json({ 
    status: 'OK', 
    service: 'Tennis Court Monitor API',
    timestamp: new Date().toISOString()
  });
});

// Register push token
app.post('/api/register-push-token', (req, res) => {
  const { token } = req.body;
  if (token && Expo.isExpoPushToken(token)) {
    pushTokens.add(token);
    console.log(`Registered push token: ${token}`);
    res.json({ success: true });
  } else {
    res.status(400).json({ error: 'Invalid push token' });
  }
});

// Get logs
app.get('/api/logs', async (req, res) => {
  try {
    const data = await readData();
    res.json(data.logs);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch logs' });
  }
});

// Get current availability
app.get('/api/availability', async (req, res) => {
  try {
    const data = await readData();
    const latest = data.availabilities[data.availabilities.length - 1];
    res.json({
      latest: latest || null,
      lastCheck: data.lastCheck,
      history: data.availabilities.slice(-10)
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch availability' });
  }
});

// Force check availability
app.post('/api/check-now', async (req, res) => {
  try {
    const availability = await checkCourtAvailability();
    res.json({ success: true, data: availability });
  } catch (error) {
    res.status(500).json({ error: 'Failed to check availability' });
  }
});

// Test notification
app.post('/api/test-notification', async (req, res) => {
  try {
    await sendPushNotifications('🎾 Test Notification', 'Tennis court monitor is working!');
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Failed to send test notification' });
  }
});

// Schedule court monitoring every 15 minutes
cron.schedule('*/15 * * * *', async () => {
  console.log('Running scheduled court availability check...');
  try {
    await checkCourtAvailability();
  } catch (error) {
    console.error('Scheduled check failed:', error);
  }
});

// Initialize and start server
async function startServer() {
  await initDB();
  
  app.listen(PORT, () => {
    console.log(`Tennis Court Monitor API running on port ${PORT}`);
    console.log('Scheduled monitoring every 15 minutes');
    
    // Do initial check
    setTimeout(() => {
      checkCourtAvailability().catch(console.error);
    }, 5000);
  });
}

startServer().catch(console.error);