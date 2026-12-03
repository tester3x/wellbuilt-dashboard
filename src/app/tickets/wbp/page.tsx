'use client';
import {AppHeader} from '@/components/AppHeader';
import {WbpTicketRegister} from '@/components/WbpTicketRegister';
export default function WbpRegisterPage() {
  return <div className="min-h-screen bg-gray-900"><AppHeader/><main className="mx-auto max-w-7xl p-6"><WbpTicketRegister/></main></div>;
}
