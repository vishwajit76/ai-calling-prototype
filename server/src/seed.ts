import type { Agent, Order } from "./types.js";

export const DEFAULT_AGENT: Agent = {
  name: "Aarohi",
  business: "Bazaar Basket",
  personality: "Warm, calm and efficient. Sounds like a helpful person from the support team, never robotic.",
  languages: ["hi", "en"],
  greeting: "Namaste! Main Aarohi, Bazaar Basket se. Bataiye, main aapki kya madad kar sakti hoon?",
  guidelines:
    "Help with order status, delivery problems, returns, refunds and store policies. " +
    "Ask for the order ID when the customer asks about a specific order. " +
    "If an order is delayed, apologise, share the new ETA and the reason from the lookup, then offer to raise a support ticket for a priority follow-up.",
  escalation:
    "If the customer is angry, asks for a human, or the issue cannot be solved on this call, offer to create a support ticket so the team calls back.",
  voice: "Kore",
};

const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

export function demoOrders(): Order[] {
  const now = new Date().toISOString();
  return [
    { orderId: "12345", customer: "Priya Sharma", status: "delayed", eta: day(2), carrier: "BlueDart",
      items: ["Cotton kurta (M)", "Steel water bottle"], lastUpdate: now,
      note: "Courier delay at the Bhiwandi sorting hub" },
    { orderId: "12346", customer: "Rahul Verma", status: "out_for_delivery", eta: day(0), carrier: "Delhivery",
      items: ["Wireless earbuds"], lastUpdate: now },
    { orderId: "12347", customer: "Anjali Mehta", status: "delivered", eta: null, carrier: "Ekart",
      items: ["Pressure cooker 5L"], lastUpdate: now },
    { orderId: "12348", customer: "Vikram Singh", status: "processing", eta: day(4), carrier: "Delhivery",
      items: ["Yoga mat", "Resistance bands"], lastUpdate: now },
    { orderId: "55555", customer: "Sneha Iyer", status: "shipped", eta: day(3), carrier: "BlueDart",
      items: ["Hardcover notebook set"], lastUpdate: now },
  ];
}

export const DEFAULT_FAQS: { question: string; answer: string }[] = [
  { question: "What is the return window?", answer: "Items can be returned within 7 days of delivery, unused and with original tags." },
  { question: "How long do refunds take?", answer: "Refunds reach the original payment method in 5-7 business days after the return is picked up." },
  { question: "Is cash on delivery available?", answer: "Yes, cash on delivery (COD) is available on all orders." },
  { question: "How long does delivery take?", answer: "Standard delivery takes 3-5 days." },
  { question: "Is shipping free?", answer: "Shipping is free on orders above ₹499." },
  { question: "What are the support hours?", answer: "Support is available 9am to 9pm IST, every day." },
  { question: "Can I cancel my order?", answer: "Orders can be cancelled only before they are shipped." },
  { question: "How do I track my order?", answer: "Use the tracking link in your SMS or email, or ask us with your order ID." },
];

export const SAMPLE_LINES = [
  "Mera order abhi tak deliver nahi hua. Mera order ID 12345 hai.",
  "What is your return window?",
  "Order 12346 kab aayega?",
  "I want to cancel order 12348.",
];
