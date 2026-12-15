import {
  Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";

export default function TrafficChart({ data, gradientId }: {
  data: Array<{ time: string; visits: number }>;
  gradientId: string;
}) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={data} margin={{ top: 10, right: 7, left: -20, bottom: 0 }}>
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#31c5e8" stopOpacity={0.24} />
            <stop offset="95%" stopColor="#31c5e8" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid stroke="#192a3e" strokeDasharray="3 5" vertical={false} />
        <XAxis dataKey="time" tick={{ fill: "#73859c", fontSize: 11 }} axisLine={false} tickLine={false} />
        <YAxis allowDecimals={false} tick={{ fill: "#73859c", fontSize: 11 }} axisLine={false} tickLine={false} />
        <Tooltip contentStyle={{ background: "#0d1a2a", border: "1px solid #27384e", borderRadius: 8 }} />
        <Area type="monotone" dataKey="visits" stroke="#36c8e9" strokeWidth={2} fill={`url(#${gradientId})`} />
      </AreaChart>
    </ResponsiveContainer>
  );
}
