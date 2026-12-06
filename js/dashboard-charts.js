// Campus Connect One - Dashboard Visualization Engine
// Powered by Recharts for real-time campus activity analytics.

import { db } from './firebase.js';
import { collection, getDocs, query, orderBy, limit } from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-firestore.js';

function formatDayLabel(dateKey) {
  if (!dateKey) return '';
  const dt = new Date(`${dateKey}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return String(dateKey);
  return dt.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
}

/**
 * Renders the 'Campus Pulse' activity trend chart.
 * Visualizes new posts and active issues over the last 7 days from publicStats/daily/days.
 */
export async function renderCampusPulseChart() {
  const container = document.getElementById('campusPulseChart');
  if (!container) return;

  if (!db) {
    container.innerHTML = `<div class="small muted" style="padding:20px;text-align:center">Activity trends appear after the first week</div>`;
    return;
  }

  try {
    const snap = await getDocs(query(collection(db, 'publicStats', 'daily', 'days'), orderBy('date', 'desc'), limit(7)));
    if (snap.empty) {
      container.innerHTML = `<div class="small muted" style="padding:20px;text-align:center">Activity trends appear after the first week</div>`;
      return;
    }

    const docs = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => String(a.date || a.id).localeCompare(String(b.date || b.id)));

    const data = docs.map((d) => ({
      name: formatDayLabel(d.date || d.id),
      posts: Number(d.posts || 0),
      issues: Number(d.issues || 0)
    }));

    // Load React and Recharts dependencies from unpkg
    const [React, ReactDOM] = await Promise.all([
      import('https://unpkg.com/react@18/umd/react.production.min.js').then(() => window.React),
      import('https://unpkg.com/react-dom@18/umd/react-dom.production.min.js').then(() => window.ReactDOM)
    ]);

    await import('https://unpkg.com/recharts@2.12.7/umd/Recharts.js');
    const { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid } = window.Recharts;

    const PulseChart = () => {
      return React.createElement(ResponsiveContainer, { width: '100%', height: '100%' },
        React.createElement(AreaChart, { data: data, margin: { top: 5, right: 0, left: -20, bottom: 0 } },
          React.createElement(CartesianGrid, { strokeDasharray: '3 3', vertical: false, stroke: 'rgba(255,255,255,0.05)' }),
          React.createElement(XAxis, { 
            dataKey: 'name', 
            axisLine: false, 
            tickLine: false, 
            tick: { fill: 'rgba(255,255,255,0.4)', fontSize: 10 } 
          }),
          React.createElement(YAxis, { 
            axisLine: false, 
            tickLine: false, 
            tick: { fill: 'rgba(255,255,255,0.4)', fontSize: 10 } 
          }),
          React.createElement(Tooltip, {
            contentStyle: { 
              backgroundColor: '#1a1a24', 
              border: '1px solid rgba(255,255,255,0.1)', 
              borderRadius: '8px',
              fontSize: '12px'
            },
            itemStyle: { padding: '2px 0' }
          }),
          React.createElement(Area, {
            type: 'monotone',
            dataKey: 'posts',
            stroke: '#5b5cf0',
            strokeWidth: 3,
            fillOpacity: 1,
            fill: 'url(#colorPosts)'
          }),
          React.createElement(Area, {
            type: 'monotone',
            dataKey: 'issues',
            stroke: '#f43f5e',
            strokeWidth: 3,
            fillOpacity: 1,
            fill: 'url(#colorIssues)'
          }),
          React.createElement('defs', null,
            React.createElement('linearGradient', { id: 'colorPosts', x1: '0', y1: '0', x2: '0', y2: '1' },
              React.createElement('stop', { offset: '5%', stopColor: '#5b5cf0', stopOpacity: 0.3 }),
              React.createElement('stop', { offset: '95%', stopColor: '#5b5cf0', stopOpacity: 0 })
            ),
            React.createElement('linearGradient', { id: 'colorIssues', x1: '0', y1: '0', x2: '0', y2: '1' },
              React.createElement('stop', { offset: '5%', stopColor: '#f43f5e', stopOpacity: 0.3 }),
              React.createElement('stop', { offset: '95%', stopColor: '#f43f5e', stopOpacity: 0 })
            )
          )
        )
      );
    };

    const root = ReactDOM.createRoot(container);
    root.render(React.createElement(PulseChart));

  } catch (err) {
    console.error('[CampusPulse] Visualization error:', err);
    container.innerHTML = `<div class="small muted" style="padding:20px;text-align:center">Activity trends appear after the first week</div>`;
  }
}
