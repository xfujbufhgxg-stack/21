import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI } from "@google/genai";
import dotenv from "dotenv";

dotenv.config();

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json());

  // API route for Gemini Bot testing
  app.post("/api/marketing/test-bot", async (req, res) => {
    try {
      const { message, instructions, knowledgeBase, companyInfo, chatHistory, quickReplies, botSettings } = req.body;
      
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        return res.status(500).json({ error: "مفتاح Gemini API غير متاح في إعدادات خادم التطبيق. يرجى إضافته في الإعدادات." });
      }

      const ai = new GoogleGenAI({
        apiKey: apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          }
        }
      });

      // Assemble system instruction from instructions, knowledge base, company info, and bot settings
      let systemPrompt = `أنت بوت ذكاء اصطناعي ذكي للرد التلقائي على عملاء واتساب باسم المنشأة.

معلومات النشاط التجاري الحالية:
- اسم النشاط: ${companyInfo?.name || 'غير محدد'}
- نوع النشاط: ${companyInfo?.type || 'غير محدد'}
- وصف النشاط: ${companyInfo?.description || 'غير محدد'}
- الخدمات: ${companyInfo?.services || 'غير محدد'}
- المنتجات: ${companyInfo?.products || 'غير محدد'}
- ساعات العمل: ${companyInfo?.hours || 'غير محدد'}
- أيام العمل: ${companyInfo?.days || 'غير محدد'}
- الموقع: ${companyInfo?.location || 'غير محدد'}، المدينة: ${companyInfo?.city || 'غير محدد'}، الدولة: ${companyInfo?.country || 'غير محدد'}
- التواصل: هاتف (${companyInfo?.phone || 'غير محدد'})، بريد (${companyInfo?.email || 'غير محدد'})، موقع إلكتروني (${companyInfo?.website || 'غير محدد'})
- روابط التواصل: ${companyInfo?.socials || 'غير محدد'}

التعليمات الإرشادية الخاصة بك (يجب الالتزام بها تماماً):
${instructions || 'تحدث بلطف واحترافية وبشكل مختصر.'}

قاعدة المعرفة الأساسية الخاصة بك (هي المصدر الوحيد للمعلومات الموثوقة):
${knowledgeBase || 'لا توجد تفاصيل إضافية في قاعدة المعرفة.'}

${quickReplies && quickReplies.length > 0 ? `الردود السريعة المتاحة للمنشأة (يمكنك اقتراحها أو استخدام قيمها للرد):
${quickReplies.map((qr: any) => `- ${qr.title}: ${qr.content}`).join('\n')}` : ''}

إعدادات الاستجابة للبوت:
- تشغيل الذكاء الاصطناعي: ${botSettings?.aiEnabled ? 'نعم' : 'لا'}
- إرسال رسالة عند عدم فهم السؤال: ${botSettings?.ununderstoodMsgEnabled ? 'نعم' : 'لا'}
- تحويل المحادثة لموظف عند عدم المعرفة: ${botSettings?.transferToAgentEnabled ? 'نعم' : 'لا'}

ملاحظات هامة جداً لالتزام البوت:
1. لا تقم أبداً باختراع أي معلومات، أسعار، أو شروط غير موجودة في قاعدة المعرفة أو معلومات النشاط.
2. إذا طلب العميل معلومات غير موجودة أو لم تكن واثقاً من الإجابة، قل للعميل بلباقة أنه سيتم تحويل طلبه إلى موظف وسيقوم بالرد عليه في أقرب وقت.
3. أجب بنفس لغة العميل دائماً وبشكل احترافي وودود.
4. اجعل الردود مختصرة وسهلة القراءة على شاشات الجوال.`;

      // Structure chat history
      const contents = [];
      if (chatHistory && Array.isArray(chatHistory)) {
        for (const msg of chatHistory) {
          contents.push({
            role: msg.role === 'user' ? 'user' : 'model',
            parts: [{ text: msg.text }]
          });
        }
      }
      contents.push({
        role: 'user',
        parts: [{ text: message }]
      });

      const response = await ai.models.generateContent({
        model: "gemini-3.5-flash",
        contents: contents,
        config: {
          systemInstruction: systemPrompt,
          temperature: 0.7,
        },
      });

      res.json({ reply: response.text });
    } catch (error: any) {
      console.error("Gemini API Error:", error);
      res.status(500).json({ error: error.message || "حدث خطأ أثناء معالجة الرد من الذكاء الاصطناعي." });
    }
  });

  // API route for WhatsApp status proxy
  app.post("/api/whatsapp/status", async (req, res) => {
    try {
      const { provider, instanceId, token } = req.body;
      if (!instanceId || !token) {
        return res.status(400).json({ error: "معرف المثيل والرمز السري مطلوبان" });
      }

      if (provider === 'ultramsg') {
        const url = `https://api.ultramsg.com/${instanceId}/instance/status?token=${token}`;
        const resp = await fetch(url);
        const data = await resp.json();
        // UltraMsg returns status, e.g. "connected", "disconnected", "standby"
        return res.json({ provider, status: data.status || "unknown", raw: data });
      } else if (provider === 'green-api') {
        const url = `https://api.green-api.com/waInstance${instanceId}/getStateInstance/${token}`;
        const resp = await fetch(url);
        const data = await resp.json();
        // Green-API returns stateInstance: "authorized", "notAuthorized", etc.
        const state = data.stateInstance || "unknown";
        let status = "disconnected";
        if (state === "authorized") status = "connected";
        else if (state === "notAuthorized") status = "standby"; // Ready to scan QR
        return res.json({ provider, status, raw: data });
      } else if (provider === 'meta') {
        // Meta Cloud API: validation by fetching phone number metadata
        const url = `https://graph.facebook.com/v20.0/${instanceId}`;
        const resp = await fetch(url, {
          headers: { "Authorization": `Bearer ${token}` }
        });
        const data = await resp.json();
        if (resp.ok && data.id) {
          return res.json({ provider, status: "connected", raw: data });
        } else {
          const errorMsg = data.error?.message || "فشل التحقق من رمز Meta";
          return res.json({ provider, status: "disconnected", error: errorMsg, raw: data });
        }
      } else {
        return res.status(400).json({ error: "مزود الخدمة غير مدعوم" });
      }
    } catch (error: any) {
      console.error("WhatsApp Status Proxy Error:", error);
      res.status(500).json({ error: error.message || "فشل الاتصال بمزود الخدمة" });
    }
  });

  // API route for WhatsApp QR code proxy
  app.get("/api/whatsapp/qr", async (req, res) => {
    try {
      const { provider, instanceId, token } = req.query;
      if (!instanceId || !token) {
        return res.status(400).send("معرف المثيل والرمز السري مطلوبان");
      }

      if (provider === 'ultramsg') {
        const url = `https://api.ultramsg.com/${instanceId}/instance/qr?token=${token}`;
        const resp = await fetch(url);
        if (!resp.ok) throw new Error("فشل الحصول على الرمز من UltraMsg");
        
        const arrayBuffer = await resp.arrayBuffer();
        const buffer = Buffer.from(arrayBuffer);
        res.setHeader("Content-Type", "image/png");
        return res.send(buffer);
      } else if (provider === 'green-api') {
        const url = `https://api.green-api.com/waInstance${instanceId}/qr/${token}`;
        const resp = await fetch(url);
        const data = await resp.json();
        
        if (data && data.type === "qr" && data.message) {
          // Green-API returns base64 of the QR
          const base64Data = data.message;
          const imgBuffer = Buffer.from(base64Data, 'base64');
          res.setHeader("Content-Type", "image/png");
          return res.send(imgBuffer);
        } else {
          return res.status(404).send("لم يتم العثور على رمز QR، قد يكون الجهاز متصلاً بالفعل");
        }
      } else {
        return res.status(400).send("مزود الخدمة غير مدعوم");
      }
    } catch (error: any) {
      console.error("WhatsApp QR Proxy Error:", error);
      res.status(500).send(error.message || "فشل جلب رمز الاستجابة السريعة");
    }
  });

  // API route for sending test message
  app.post("/api/whatsapp/send-test", async (req, res) => {
    try {
      const { provider, instanceId, token, to, message } = req.body;
      if (!instanceId || !token || !to || !message) {
        return res.status(400).json({ error: "يرجى ملء جميع البيانات المطلوبة" });
      }

      // Clean the phone number (remove +, spaces, leading zeros if required)
      const cleanPhone = to.replace(/[\s\+\-]/g, "");

      if (provider === 'ultramsg') {
        const url = `https://api.ultramsg.com/${instanceId}/messages/chat`;
        const resp = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            token: token as string,
            to: cleanPhone,
            body: message
          })
        });
        const data = await resp.json();
        return res.json({ success: resp.ok, data });
      } else if (provider === 'green-api') {
        const url = `https://api.green-api.com/waInstance${instanceId}/sendMessage/${token}`;
        const resp = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chatId: `${cleanPhone}@c.us`,
            message: message
          })
        });
        const data = await resp.json();
        return res.json({ success: resp.ok, data });
      } else if (provider === 'meta') {
        const url = `https://graph.facebook.com/v20.0/${instanceId}/messages`;
        const resp = await fetch(url, {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${token}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            messaging_product: "whatsapp",
            recipient_type: "individual",
            to: cleanPhone,
            type: "text",
            text: {
              preview_url: false,
              body: message
            }
          })
        });
        const data = await resp.json();
        const isSuccess = resp.ok && (data.messages || data.success || !data.error);
        return res.json({ success: isSuccess, data });
      } else {
        return res.status(400).json({ error: "مزود الخدمة غير مدعوم" });
      }
    } catch (error: any) {
      console.error("WhatsApp Send Test Error:", error);
      res.status(500).json({ error: error.message || "فشل إرسال الرسالة عبر المزود" });
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on port ${PORT}`);
  });
}

startServer();
