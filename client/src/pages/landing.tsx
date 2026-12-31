import { Card, CardContent } from "@/components/ui/card";
import {
  CheckCircle,
  DollarSign,
  MessageCircle,
  Home,
  Users,
  Calendar,
} from "lucide-react";
import { useEffect } from "react";
import { Link } from "wouter";

export default function Landing() {
  // Scroll to top on page load
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  const features = [
    {
      icon: CheckCircle,
      title: "Chores",
      description:
        "See what needs doing, who has it and when it is due",
      gradient: "from-emerald-400 to-cyan-400",
    },
    {
      icon: DollarSign,
      title: "Split Expenses",
      description: "Split a bill evenly, by amount or by percentage, and see who owes what",
      gradient: "from-blue-400 to-purple-400",
    },
    {
      icon: MessageCircle,
      title: "Group Chat",
      description:
        "One chat for the household, with notifications if you want them",
      gradient: "from-pink-400 to-rose-400",
    },
    {
      icon: Calendar,
      title: "Shared Calendar",
      description: "Rent day, visitors and house meetings in one place",
      gradient: "from-orange-400 to-amber-400",
    },
    {
      icon: Users,
      title: "Household Management",
      description: "Invite people with a code. The admin can remove someone",
      gradient: "from-violet-400 to-indigo-400",
    },
    {
      icon: Home,
      title: "Room Listings",
      description: "Post a room or look for one",
      gradient: "from-teal-400 to-green-400",
    },
  ];

  return (
    // On a wide screen the page goes on beside the column, so none of its own colours are drawn there.
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-blue-50 to-indigo-50 dark:from-slate-900 dark:via-slate-800 dark:to-slate-900 sm:bg-none">
      {/* Hero Section */}
      <div className="relative overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-r from-blue-600/5 to-purple-600/5 dark:from-blue-600/10 dark:to-purple-600/10 sm:hidden"></div>

        <div className="relative max-w-3xl mx-auto px-6 pt-20 pb-16 text-center">
          {/* Logo/Brand */}
          <div className="mb-8">
            <div className="w-20 h-20 mx-auto mb-6 bg-gradient-to-br from-emerald-400 to-cyan-400 rounded-3xl flex items-center justify-center shadow-2xl shadow-emerald-500/25">
              <Home size={32} className="text-white" />
            </div>
            <h1 className="font-bold text-[#1a1a1a] dark:text-white text-[32px] leading-tight mb-4">
              myRoommate
            </h1>
            <p className="text-lg text-gray-600 dark:text-gray-300 max-w-md mx-auto leading-relaxed">
              Chores, bills, calendar and chat for the people you live with.
            </p>
          </div>

          {/* Main CTA */}
          <Link
            href="/auth"
            className="flex items-center justify-center w-full max-w-sm mx-auto h-14 bg-gradient-to-r from-emerald-700 to-cyan-700 text-white font-semibold rounded-2xl shadow-xl shadow-emerald-500/25 mb-4"
          >
            Get Started for Free
          </Link>
          <Link
            href="/roommates"
            className="flex items-center justify-center w-full max-w-sm mx-auto h-14 font-semibold rounded-2xl mb-10"
            style={{ background: "var(--surface-overlay)", border: "1px solid var(--border-strong)", color: "var(--text-primary)" }}
          >
            Browse Rooms
          </Link>

          {/* Trust Indicators */}
          <div className="flex items-center justify-center space-x-6 text-sm text-gray-600 dark:text-gray-300">
            <div className="flex items-center space-x-2">
              <div className="w-2 h-2 bg-emerald-400 rounded-full"></div>
              <span>Free to use</span>
            </div>
            <div className="flex items-center space-x-2">
              <div className="w-2 h-2 bg-blue-400 rounded-full"></div>
              <span>No credit card</span>
            </div>
          </div>
        </div>
      </div>

      {/* Features Grid */}
      <div className="max-w-4xl mx-auto px-6 pb-20">
        <div className="max-w-3xl mx-auto px-6 py-12 text-center">
          <h2 className="font-semibold text-[#1a1a1a] dark:text-white text-[24px] mb-4">
            What you can do
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {features.map((feature, index) => {
            const IconComponent = feature.icon;
            return (
              <Card
                key={index}
                className="bg-white/70 dark:bg-slate-800/70 backdrop-blur-xl border border-white/30 dark:border-slate-700/30 rounded-3xl shadow-2xl shadow-gray-200/50 dark:shadow-slate-900/50 hover:scale-[1.02] transition-all duration-200 group"
                style={{
                  animationDelay: `${index * 0.1}s`,
                }}
              >
                <CardContent className="p-6">
                  <div
                    className={`w-12 h-12 bg-gradient-to-br ${feature.gradient} rounded-2xl flex items-center justify-center mb-4 group-hover:scale-110 transition-transform duration-200 shadow-lg`}
                  >
                    <IconComponent size={20} className="text-white" />
                  </div>
                  <h3 className="font-semibold text-[#1a1a1a] dark:text-white text-[18px] mb-2">
                    {feature.title}
                  </h3>
                  <p className="text-gray-600 dark:text-gray-300 text-sm leading-relaxed">
                    {feature.description}
                  </p>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </div>

      {/* Bottom CTA */}
      <div className="max-sm:bg-white/60 max-sm:dark:bg-slate-800/60 max-sm:backdrop-blur-lg max-sm:border-t border-white/20 dark:border-slate-700/20">
        <div className="max-w-3xl mx-auto px-6 py-12 text-center">
          <h3 className="font-semibold text-[#1a1a1a] dark:text-white text-[20px] mb-3">
            Set up your household
          </h3>
          <p className="text-gray-600 dark:text-gray-300 mb-8">
            Create one, or join with an invite code from a roommate.
          </p>
          <Link
            href="/auth"
            className="inline-flex items-center justify-center h-12 px-8 bg-gradient-to-r from-emerald-700 to-cyan-700 text-white font-semibold rounded-xl shadow-lg shadow-emerald-500/25"
          >
            Get Started
          </Link>
        </div>
      </div>
    </div>
  );
}
