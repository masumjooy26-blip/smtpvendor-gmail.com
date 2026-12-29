import { Lang } from './types';

export const COPY: Record<
  Lang,
  {
    brandTagline: string;
    nav: {
      overview: string;
      desktop: string;
      files: string;
      smtp: string;
      accounts: string;
      shares: string;
      sender: string;
      business: string;
      workers: string;
      mesh: string;
      reports: string;
    };
    breadcrumbs: Record<string, string>;
    refresh: string;
    commandPlaceholder: string;
    sendCommand: string;
    voiceRecord: string;
    voiceStop: string;
    voiceSpeak: string;
    pendingApprovalAlert: string;
    cpuLoad: string;
    ramUsed: string;
    diskSpace: string;
    workspaceFiles: string;
    pendingApprovals: string;
    duplicatesFound: string;
    backupsSaved: string;
    readinessTitle: string;
    readinessSubtitle: string;
    approve: string;
    reject: string;
    restore: string;
    downloadReport: string;
    generateSystemReport: string;
    generateFileReport: string;
  }
> = {
  bn: {
    brandTagline: 'আপনার পার্সোনাল AI · আপনার PC · আপনার নিয়ন্ত্রণ',
    nav: {
      overview: 'কমান্ড সেন্টার',
      desktop: 'ডেস্কটপ ও PC',
      files: 'ফাইল অপটিমাইজেশন',
      smtp: 'Gmail SMTP',
      accounts: 'লগইন, 2FA ও পাসওয়ার্ড',
      shares: 'শেয়ার ট্র্যাক ও ফোল্ডার',
      sender: 'SMTP ডাটা সেন্ডার',
      business: 'বিজনেস হিসাব',
      workers: 'Master ওয়ার্কার কন্ট্রোল',
      mesh: 'মোবাইল ও LAN শেয়ার',
      reports: 'রিপোর্ট ও সিকিউরিটি',
    },
    breadcrumbs: {
      overview: 'mIT / AI কমান্ড সেন্টার',
      desktop: 'mIT / ডেস্কটপ ম্যানেজমেন্ট',
      files: 'mIT / ফাইল ও ব্যাকআপ অপটিমাইজার',
      smtp: 'mIT / Gmail SMTP ও সিকিউরিটি',
      accounts: 'MHITSOLUTION · abdulla al noman / লগইন, 2FA ও পাসওয়ার্ড হাব',
      shares: 'MHITSOLUTION · abdulla al noman / Admin শেয়ার ট্র্যাক ও ফোল্ডার ড্যাশবোর্ড',
      sender: 'MHITSOLUTION · abdulla al noman / Advance SMTP ডাটা সেন্ডার',
      business: 'MHITSOLUTION · abdulla al noman / বিজনেস হিসাব',
      workers: 'MHITSOLUTION · abdulla al noman / Master কন্ট্রোল — ওয়ার্কার ম্যানেজমেন্ট',
      mesh: 'mIT / মোবাইল-টু-mIT এনক্রিপ্টেড চ্যাট ও মিডিয়া শেয়ার',
      reports: 'mIT / রিপোর্ট, ব্যাকআপ ও অনুমোদন',
    },
    refresh: 'রিফ্রেশ',
    commandPlaceholder: 'বাংলা বা ইংরেজিতে নির্দেশ লিখুন (যেমন: Duplicate ফাইল খুঁজে দেখাও, SMTP 587 পরীক্ষা করো)...',
    sendCommand: 'নির্দেশ পাঠান',
    voiceRecord: 'ভয়েস নির্দেশ',
    voiceStop: 'রেকর্ডিং থামান',
    voiceSpeak: 'কণ্ঠে শুনুন',
    pendingApprovalAlert: 'অনুমোদনের অপেক্ষায় থাকা কাজ',
    cpuLoad: 'CPU লোড',
    ramUsed: 'RAM ব্যবহার',
    diskSpace: 'Disk স্পেস',
    workspaceFiles: 'ওয়ার্কস্পেস ফাইল',
    pendingApprovals: 'অপেক্ষমাণ অনুমোদন',
    duplicatesFound: 'ডুপ্লিকেট ফাইল গ্রুপ',
    backupsSaved: 'সংরক্ষিত ব্যাকআপ',
    readinessTitle: 'mIT মডিউল ও বাস্তব অবস্থা',
    readinessSubtitle: 'Cloud Gemini AI এবং লোকাল Windows Bridge সমন্বিত আর্কিটেকচার',
    approve: 'অনুমোদন করুন',
    reject: 'বাতিল করুন',
    restore: 'পুনরুদ্ধার (Restore)',
    downloadReport: 'রিপোর্ট ডাউনলোড',
    generateSystemReport: 'PC সিস্টেম রিপোর্ট তৈরি',
    generateFileReport: 'ফাইল অপটিমাইজেশন রিপোর্ট তৈরি',
  },
  en: {
    brandTagline: 'Your Personal AI · Your PC · Your Control',
    nav: {
      overview: 'Command Center',
      desktop: 'Desktop & PC',
      files: 'File Optimizer',
      smtp: 'Gmail SMTP',
      accounts: 'Login, 2FA & Password',
      shares: 'Share Track & Folders',
      sender: 'SMTP Data Sender',
      business: 'Business Hisab',
      workers: 'Master Worker Control',
      mesh: 'Mobile & LAN Share',
      reports: 'Reports & Security',
    },
    breadcrumbs: {
      overview: 'mIT / AI Command Center',
      desktop: 'mIT / Desktop Management',
      files: 'mIT / File & Backup Optimizer',
      smtp: 'mIT / Gmail SMTP & Security',
      accounts: 'MHITSOLUTION · abdulla al noman / Account Login, 2FA & Password Hub',
      shares: 'MHITSOLUTION · abdulla al noman / Admin Share Track & Folder Manager',
      sender: 'MHITSOLUTION · abdulla al noman / Advance SMTP Data Sender',
      business: 'MHITSOLUTION · abdulla al noman / Business Hisab',
      workers: 'MHITSOLUTION · abdulla al noman / Master Worker Control',
      mesh: 'mIT / mIT-to-mIT Encrypted Chat, Picture & Video Share',
      reports: 'mIT / Reports, Backups & Approvals',
    },
    refresh: 'Refresh',
    commandPlaceholder: 'Type a command in Bengali or English (e.g. Find duplicate files, Probe Gmail SMTP 587)...',
    sendCommand: 'Execute',
    voiceRecord: 'Voice Input',
    voiceStop: 'Stop Mic',
    voiceSpeak: 'Speak Reply',
    pendingApprovalAlert: 'Pending Approvals',
    cpuLoad: 'CPU Load',
    ramUsed: 'Memory Used',
    diskSpace: 'Disk Used',
    workspaceFiles: 'Workspace Files',
    pendingApprovals: 'Pending Approvals',
    duplicatesFound: 'Duplicate Groups',
    backupsSaved: 'Saved Backups',
    readinessTitle: 'mIT Module Architecture & Status',
    readinessSubtitle: 'Cloud Gemini AI paired with Local Workspace & Windows 11 Desktop Bridge',
    approve: 'Approve',
    reject: 'Reject',
    restore: 'Restore Backup',
    downloadReport: 'Download Report',
    generateSystemReport: 'Generate System Report',
    generateFileReport: 'Generate File Report',
  },
};

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / Math.pow(1024, idx);
  return `${value >= 10 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}
