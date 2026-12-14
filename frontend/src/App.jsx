import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity, BarChart3, BrainCircuit, Check, ChevronDown, Clock3, CloudUpload,
  Database, FileSpreadsheet, Flame, Gauge, LayoutDashboard, LoaderCircle, Menu,
  MoreHorizontal, Play, RefreshCw, Search, ShieldCheck, Sparkles, Trash2,
  TrendingUp, Upload, Zap
} from 'lucide-react';
import {
  Area, AreaChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer,
  Tooltip, XAxis, YAxis
} from 'recharts';
import './dynamic.css';

const API = import.meta.env.VITE_API_URL || 'http://localhost:8000/api';
const formatNumber = value => value == null ? '—' : Number(value).toLocaleString(undefined, { maximumFractionDigits: 2 });
const formatDate = value => value ? new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: '2-digit' }) : '—';
const formatDateTime = value => value ? new Date(value).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';

async function request(path, options = {}) {
  const response = await fetch(`${API}${path}`, options);
  const data = await response.json().catch(() => ({ detail: 'The server returned an unexpected response.' }));
  if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : JSON.stringify(data.detail || 'Request failed.'));
  return data;
}

function App() {
  const [page, setPage] = useState('overview');
  const [datasets, setDatasets] = useState([]);
  const [selected, setSelected] = useState('');
  const [preview, setPreview] = useState(null);
  const [summary, setSummary] = useState(null);
  const [runs, setRuns] = useState([]);
  const [activeRun, setActiveRun] = useState(null);
  const [health, setHealth] = useState('checking');
  const [busy, setBusy] = useState('');
  const [dataLoading, setDataLoading] = useState(false);
  const [notice, setNotice] = useState(null);
  const [file, setFile] = useState(null);
  const [mobile, setMobile] = useState(false);
  const [search, setSearch] = useState('');
  const [horizon, setHorizon] = useState(24);
  const [modelChoice, setModelChoice] = useState('both');
  const [viewedRunId, setViewedRunId] = useState('');
  const [historyFilter, setHistoryFilter] = useState('');
  const loadSequence = useRef(0);
  const notificationTimer = useRef(null);

  const dataset = datasets.find(item => item.id === selected);
  const result = activeRun?.results || {};
  const tft = result.tft;
  const prophet = result.prophet;
  const cadenceSeconds = summary?.step_seconds || tft?.step_seconds || prophet?.step_seconds || 3600;
  const maxHorizon = Math.max(1, modelChoice === 'prophet'
    ? (summary?.prophet_max_forecast_steps || 168)
    : (summary?.max_forecast_steps || 168));
  const horizonLabel = tft?.horizon_label || prophet?.horizon_label || summary?.horizon_label || 'forecast horizon';
  const requestedHorizonLabel = useMemo(() => {
    const seconds = Number(horizon) * Number(cadenceSeconds);
    if (seconds >= 86400) {
      const days = seconds / 86400;
      return `${Number(days.toFixed(2))} ${days === 1 ? 'day' : 'days'}`;
    }
    if (seconds >= 3600) {
      const hours = seconds / 3600;
      return `${Number(hours.toFixed(2))} ${hours === 1 ? 'hour' : 'hours'}`;
    }
    const minutes = seconds / 60;
    return `${Number(minutes.toFixed(2))} ${minutes === 1 ? 'minute' : 'minutes'}`;
  }, [horizon, cadenceSeconds]);

  const notify = (type, message) => {
    setNotice({ type, message });
    clearTimeout(notificationTimer.current);
    notificationTimer.current = setTimeout(() => setNotice(null), 5000);
  };

  const loadDataset = async (id, knownRuns) => {
    const sequence = ++loadSequence.current;
    if (!id) {
      setPreview(null);
      setSummary(null);
      setActiveRun(null);
      if (knownRuns) setRuns(knownRuns);
      return;
    }
    setDataLoading(true);
    try {
      const [nextPreview, nextSummary, datasetRuns] = await Promise.all([
        request(`/datasets/${id}/preview`),
        request(`/datasets/${id}/summary`),
        knownRuns ? Promise.resolve(knownRuns) : request('/runs')
      ]);
      if (sequence !== loadSequence.current) return;
      setPreview(nextPreview);
      setSummary(nextSummary);
      setRuns(knownRuns || datasetRuns);
      const linkedRuns = (knownRuns || datasetRuns).filter(run => run.dataset_id === id);
      setActiveRun(linkedRuns.find(run => run.id === viewedRunId) || linkedRuns[0] || null);
    } catch (error) {
      if (sequence === loadSequence.current) notify('error', error.message);
    } finally {
      if (sequence === loadSequence.current) setDataLoading(false);
    }
  };

  const refresh = async preferredId => {
    try {
      const [nextDatasets, nextRuns, status] = await Promise.all([
        request('/datasets'), request('/runs'), request('/health')
      ]);
      setDatasets(nextDatasets);
      setRuns(nextRuns);
      setHealth(status.database);
      const nextId = preferredId || selected || nextDatasets[0]?.id || '';
      if (nextId && nextDatasets.some(item => item.id === nextId)) {
        if (nextId !== selected) setSelected(nextId);
        else await loadDataset(nextId, nextRuns);
      } else {
        setSelected('');
        await loadDataset('', nextRuns);
      }
    } catch (error) {
      setHealth('disconnected');
      notify('error', error.message);
    }
  };

  useEffect(() => {
    refresh();
    return () => {
      clearTimeout(notificationTimer.current);
      loadSequence.current += 1;
    };
  }, []);

  useEffect(() => {
    setPreview(null);
    setSummary(null);
    setActiveRun(null);
    loadDataset(selected);
  }, [selected, viewedRunId]);

  useEffect(() => {
    setHorizon(current => Math.min(current, maxHorizon));
  }, [maxHorizon]);

  const upload = async () => {
    if (!file) return;
    setBusy('upload');
    try {
      const body = new FormData();
      body.append('file', file);
      const created = await request('/datasets/upload', { method: 'POST', body });
      setFile(null);
      setViewedRunId('');
      setSelected(created.id);
      setPage('forecast');
      await refresh(created.id);
      notify('success', 'Dataset validated and selected. Choose a horizon and run a forecast.');
    } catch (error) {
      notify('error', error.message);
    } finally {
      setBusy('');
    }
  };

  const createDemo = async () => {
    setBusy('demo');
    try {
      const created = await request('/datasets/demo', { method: 'POST' });
      setViewedRunId('');
      setSelected(created.id);
      await refresh(created.id);
      notify('success', 'Synthetic demonstration data is ready. It is not official grid data.');
    } catch (error) {
      notify('error', error.message);
    } finally {
      setBusy('');
    }
  };

  const train = async (model = modelChoice) => {
    if (!selected) {
      notify('error', 'Import or select a dataset before starting a training run.');
      setPage('datasets');
      return;
    }
    const datasetId = selected;
    const requestedHorizon = horizon;
    setBusy(model);
    try {
      const trained = await request(`/train/${datasetId}/${model}?horizon=${encodeURIComponent(requestedHorizon)}`, { method: 'POST' });
      setSelected(datasetId);
      setViewedRunId(trained.id);
      setActiveRun(trained);
      setRuns(previous => [trained, ...previous.filter(run => run.id !== trained.id)]);
      setPage('comparison');
      const errors = Object.entries(trained.errors || {});
      if (errors.length) notify('error', errors.map(([name, message]) => `${name}: ${message}`).join(' · '));
      else notify('success', `Forecast created for ${trained.results?.tft?.horizon_label || trained.results?.prophet?.horizon_label || requestedHorizonLabel}.`);
    } catch (error) {
      notify('error', error.message);
    } finally {
      setBusy('');
    }
  };

  const chooseRun = async id => {
    try {
      const run = await request(`/runs/${id}`);
      setViewedRunId(run.id);
      setActiveRun(run);
      setSelected(run.dataset_id);
      setPage('comparison');
    } catch (error) {
      notify('error', error.message);
    }
  };

  const removeDataset = async id => {
    if (!window.confirm('Delete this dataset and its saved training history?')) return;
    try {
      await request(`/datasets/${id}`, { method: 'DELETE' });
      const nextId = datasets.find(item => item.id !== id)?.id || '';
      setViewedRunId('');
      setSelected(nextId);
      await refresh(nextId);
      notify('success', 'Dataset and linked run history deleted.');
    } catch (error) {
      notify('error', error.message);
    }
  };

  const chartData = useMemo(() => (preview?.rows || []).map(row => ({
    time: new Date(row.datetime).toLocaleString(undefined, cadenceSeconds >= 86400
      ? { month: 'short', day: 'numeric' }
      : { weekday: 'short', hour: '2-digit' }),
    demand: Number(row.demand)
  })), [preview, cadenceSeconds]);

  const forecastData = useMemo(() => {
    const primary = tft || prophet;
    if (!primary) return [];
    return (primary.future || []).map((value, index) => ({
      time: primary.future_times?.[index]
        ? new Date(primary.future_times[index]).toLocaleString(undefined, cadenceSeconds >= 86400
          ? { month: 'short', day: 'numeric' }
          : { month: 'short', day: 'numeric', hour: '2-digit' })
        : `Step ${index + 1}`,
      tft: tft?.future?.[index],
      prophet: prophet?.future?.[index]
    }));
  }, [activeRun, cadenceSeconds]);

  const nav = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'datasets', label: 'Datasets', icon: Database },
    { id: 'forecast', label: 'Forecast lab', icon: Activity },
    { id: 'comparison', label: 'Model comparison', icon: BarChart3 },
    { id: 'history', label: 'Run history', icon: Clock3 }
  ];

  const strongestCorrelation = Object.entries(summary?.correlations || {})
    .sort((left, right) => Math.abs(right[1]) - Math.abs(left[1]))[0];

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobile ? 'show' : ''}`}>
        <div className="brand">
          <div className="brand-mark"><Zap size={21} fill="currentColor" /></div>
          <div><b>powercast<span>.bd</span></b><small>GRID INTELLIGENCE</small></div>
        </div>
        <div className="workspace"><span className="workspace-dot" /> BANGLADESH POWER GRID <ChevronDown size={13} /></div>
        <div className="nav-label">WORKSPACE</div>
        <nav>
          {nav.map(item => (
            <button key={item.id} className={`nav-item ${page === item.id ? 'active' : ''}`} onClick={() => { setPage(item.id); setMobile(false); }}>
              <item.icon size={18} /><span>{item.label}</span>
              {item.id === 'comparison' && activeRun && <i className="nav-pip" />}
            </button>
          ))}
        </nav>
        <div className="side-divider" />
        <div className="nav-label">QUICK ACTIONS</div>
        <button className="nav-item" onClick={() => setPage('datasets')}><CloudUpload size={18} /><span>Import dataset</span></button>
        <button className="nav-item" onClick={() => setPage('forecast')}><Sparkles size={18} /><span>Train a model</span></button>
        <div className="sidebar-bottom">
          <div className="side-status">
            <div className="status-head"><span className={`status-light ${health === 'connected' ? 'online' : ''}`} /> API & DATABASE</div>
            <strong>{health === 'connected' ? 'All systems operational' : health === 'checking' ? 'Checking connection' : 'Connection issue'}</strong>
            <small>FastAPI · MongoDB</small>
          </div>
          <div className="profile"><div className="avatar">BD</div><div><b>PowerCast Workspace</b><small>Research environment</small></div><MoreHorizontal size={17} /></div>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <button className="mobile-menu icon-btn" onClick={() => setMobile(!mobile)} aria-label="Toggle navigation"><Menu size={19} /></button>
          <div className="crumb">Workspace <span>/</span> <b>{nav.find(item => item.id === page)?.label}</b></div>
          <div className="top-actions">
            <div className="live-pill"><span /> {health === 'connected' ? 'LIVE WORKSPACE' : 'API OFFLINE'}</div>
            <button className="icon-btn" title="Refresh workspace" onClick={() => refresh()}><RefreshCw size={17} /></button>
            <div className="top-avatar">BD</div>
          </div>
        </header>

        <div className="content">
          {page === 'overview' && (
            <>
              <div className="hero-row">
                <div>
                  <div className="eyebrow"><span className="eyebrow-line" /> BANGLADESH · ENERGY ANALYTICS</div>
                  <h1>{dataset ? <>Your signal.<br /><em>Forecast forward.</em></> : <>See the demand.<br /><em>Shape tomorrow.</em></>}</h1>
                  <p className="hero-copy">{dataset ? `${dataset.name} · ${formatNumber(summary?.rows)} prepared records · ${summary?.step_label || 'frequency pending'}` : 'A connected forecasting workspace. Import a time series to make every chart, metric and forecast your own.'}</p>
                  <div className="hero-actions">
                    <button className="btn-primary" onClick={() => setPage(selected ? 'forecast' : 'datasets')}><Sparkles size={16} /> {selected ? 'Open forecast lab' : 'Import a dataset'}</button>
                    <button className="btn-ghost" onClick={() => setPage('datasets')}>Explore data <span>↗</span></button>
                  </div>
                </div>
                <div className="hero-art hero-chart">
                  {chartData.length ? (
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={chartData.slice(-64)}>
                        <defs><linearGradient id="heroFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#71e4c1" stopOpacity=".4" /><stop offset="100%" stopColor="#71e4c1" stopOpacity="0" /></linearGradient></defs>
                        <Area dataKey="demand" type="monotone" stroke="#71e4c1" strokeWidth={2} fill="url(#heroFill)" />
                      </AreaChart>
                    </ResponsiveContainer>
                  ) : <div className="orbit-core"><Zap size={35} /></div>}
                  <div className="orbit-tag tag-a"><span /> SELECTED SERIES</div>
                  <div className="orbit-tag tag-b">{summary?.step_label || 'DATA'}<small>DETECTED CADENCE</small></div>
                  <div className="orbit-tag tag-c">{summary?.available_features?.length ?? 0}<small>WEATHER FEATURES</small></div>
                </div>
              </div>

              <div className="section-heading">
                <div><div className="eyebrow">DATA-DRIVEN OVERVIEW</div><h2>Grid pulse</h2></div>
                <div className="dataset-select-wrap"><span>ACTIVE DATASET</span><select value={selected} onChange={event => { setViewedRunId(''); setSelected(event.target.value); }}><option value="">Select dataset</option>{datasets.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select></div>
              </div>
              <div className="metric-grid">
                <Metric icon={Database} label="DATA POINTS" value={formatNumber(summary?.rows)} sub={dataset ? `${formatDate(dataset.start)} — ${formatDate(dataset.end)}` : 'Import a dataset to begin'} accent="mint" />
                <Metric icon={Gauge} label="AVERAGE DEMAND" value={summary ? `${formatNumber(summary.mean_demand)} ${summary.demand_unit}` : '—'} sub={summary ? `Std. deviation ${formatNumber(summary.std_demand)} ${summary.demand_unit}` : 'Calculated from selected data'} accent="blue" />
                <Metric icon={Flame} label="PEAK DEMAND" value={summary ? `${formatNumber(summary.max_demand)} ${summary.demand_unit}` : '—'} sub={summary ? `Minimum ${formatNumber(summary.min_demand)} ${summary.demand_unit}` : 'Calculated from selected data'} accent="orange" />
                <Metric icon={BrainCircuit} label="SAVED RUNS" value={formatNumber(runs.length)} sub={dataset ? `For ${dataset.name}` : 'Select a dataset to see its runs'} accent="violet" />
              </div>

              <div className="dashboard-grid">
                <section className="panel demand-panel">
                  <div className="panel-head"><div><div className="eyebrow">SELECTED DATASET</div><h3>{dataset?.name || 'Demand timeline'}</h3><p>{summary ? `${formatNumber(summary.rows)} records · ${summary.step_label} cadence` : 'Choose a dataset to load its actual time series.'}</p></div><span className="chart-legend"><i /> DEMAND · {summary?.demand_unit || 'VALUE'}</span></div>
                  <div className="chart-wrap">{chartData.length ? <DemandChart data={chartData} unit={summary?.demand_unit || 'value'} /> : <EmptyChart onClick={() => setPage('datasets')} loading={dataLoading} />}</div>
                </section>
                <section className="panel model-panel">
                  <div className="panel-head"><div><div className="eyebrow">LATEST SELECTED RUN</div><h3>Model performance</h3></div><span className="mini-badge">{activeRun ? formatDateTime(activeRun.created_at) : 'NO RUN'}</span></div>
                  <ModelTile name="Temporal Fusion Transformer" short="TFT" desc="Sequence model · attention" icon="◈" color="mint" metric={tft?.metrics?.mae} />
                  <ModelTile name="Facebook Prophet" short="PROPHET" desc="Trend · seasonality · regressors" icon="⌁" color="blue" metric={prophet?.metrics?.mae} />
                  <button className="text-action" onClick={() => setPage(activeRun ? 'comparison' : 'forecast')}>{activeRun ? 'Inspect this run' : 'Configure a forecast'} <span>→</span></button>
                </section>
              </div>

              <div className="bottom-grid">
                <section className="panel insight-panel"><div className="insight-icon"><TrendingUp size={19} /></div><div><div className="eyebrow">OBSERVED IN THIS DATASET</div><h3>{strongestCorrelation ? `${strongestCorrelation[0]} tracks demand` : 'Dataset profile'}</h3><p>{strongestCorrelation ? `Pearson correlation ${strongestCorrelation[1]} across the prepared records. This is an observed association, not a causal claim.` : summary ? `Detected ${summary.available_features?.length || 0} varying weather regressor(s). Forecast inputs are derived from the selected dataset.` : 'Import a dataset to calculate data-specific features and correlations.'}</p></div><span className="insight-mark">✳</span></section>
                <section className="panel dataset-panel"><div className="panel-head"><div><div className="eyebrow">YOUR WORKSPACE</div><h3>Recent datasets</h3></div><button className="text-action" onClick={() => setPage('datasets')}>View all →</button></div>{datasets.slice(0, 3).map(item => <button className="dataset-line" key={item.id} onClick={() => setSelected(item.id)}><div className="file-icon"><FileSpreadsheet size={17} /></div><div className="dataset-line-info"><b>{item.name}</b><small>{formatNumber(item.rows)} records · {formatDate(item.start)} — {formatDate(item.end)}</small></div><span className="file-kind">{item.is_demo ? 'DEMO' : 'DATA'}</span></button>)}{!datasets.length && <p className="muted">No datasets yet. Import your first file.</p>}</section>
              </div>
            </>
          )}

          {page === 'datasets' && (
            <>
              <PageTitle eyebrow="DATA MANAGEMENT" title="Your data, your signal." desc="Import a CSV or spreadsheet. The same validated dataset immediately powers inspection, model training, forecasts and run history." />
              <div className="upload-grid">
                <section className="panel upload-panel">
                  <div className="upload-symbol"><Upload size={23} /></div><h3>Bring your dataset</h3>
                  <p>Time and demand columns are required. Weather fields are detected when present; sampling cadence is inferred from timestamps.</p>
                  <label className="dropzone"><input type="file" accept=".csv,.xlsx,.xls" onChange={event => setFile(event.target.files?.[0] || null)} /><CloudUpload size={26} /><b>{file?.name || 'Drop your file here, or browse'}</b><small>CSV, XLSX or XLS · Max 50 MB</small></label>
                  <button className="btn-primary full" disabled={!file || !!busy} onClick={upload}>{busy === 'upload' ? <LoaderCircle className="spin" size={16} /> : <Upload size={16} />} Validate & open forecast lab</button>
                  <div className="mapping-note"><ShieldCheck size={15} /> Required fields: timestamp/date and demand/load. At least 96 valid records.</div>
                </section>
                <section className="panel dataset-help">
                  <div className="eyebrow">QUICK START</div><h3>Explore the full workflow</h3>
                  <p>Create a clearly identified synthetic hourly series for trying preprocessing, training and comparison before using real data.</p>
                  <div className="demo-card"><div className="demo-icon"><Zap size={19} /></div><div><b>Synthetic hourly demo</b><small>Generated by the API on request</small></div><span className="demo-label">SYNTHETIC</span></div>
                  <button className="btn-secondary full" disabled={!!busy} onClick={createDemo}>{busy === 'demo' ? <LoaderCircle className="spin" size={16} /> : <Play size={15} />} Create demo dataset</button>
                  <div className="source-note"><b>Dataset guidance</b><small>Use one timestamped row per observation. Duplicate timestamps are consolidated; invalid timestamp/target rows are excluded. Check units, timezone and target column before training.</small></div>
                </section>
              </div>
              <div className="section-heading compact"><div><div className="eyebrow">CONNECTED DATA LIBRARY</div><h2>Available datasets <span className="count-chip">{datasets.length}</span></h2></div><div className="searchbox"><Search size={15} /><input placeholder="Search datasets" value={search} onChange={event => setSearch(event.target.value)} /></div></div>
              <div className="panel table-panel"><table><thead><tr><th>DATASET</th><th>RECORDS</th><th>DATE RANGE</th><th>TYPE</th><th /></tr></thead><tbody>
                {datasets.filter(item => item.name.toLowerCase().includes(search.toLowerCase())).map(item => <tr key={item.id} className={selected === item.id ? 'selected-row' : ''}><td><div className="table-file"><div className="file-icon"><FileSpreadsheet size={16} /></div><div><b>{item.name}</b><small>{item.columns?.join(' · ') || 'Structured time series'}</small></div></div></td><td>{formatNumber(item.rows)}</td><td>{formatDate(item.start)} — {formatDate(item.end)}</td><td><span className={`type-tag ${item.is_demo ? 'demo' : ''}`}>{item.is_demo ? 'SYNTHETIC' : 'UPLOADED'}</span></td><td><div className="row-actions"><button className="small-action" onClick={() => { setViewedRunId(''); setSelected(item.id); setPage('datasets'); }}>Inspect</button><button className="icon-btn danger" onClick={() => removeDataset(item.id)} title="Delete dataset"><Trash2 size={15} /></button></div></td></tr>)}
              </tbody></table>
                {!datasets.length && <div className="empty-state"><Database size={26} /><b>Your data library is empty</b><span>Upload a CSV or create a synthetic demo dataset.</span></div>}
                {datasets.length > 0 && !datasets.some(item => item.name.toLowerCase().includes(search.toLowerCase())) && <div className="empty-state"><Search size={22} /><b>No matching datasets</b><span>Try a different search term.</span></div>}
              </div>
              {selected && preview && <section className="panel preview-panel"><div className="panel-head"><div><div className="eyebrow">DATA INSPECTOR</div><h3>{dataset?.name || 'Selected dataset'}</h3><p>{formatNumber(preview.total_rows)} prepared records · latest samples shown</p></div><span className="mini-badge success"><Check size={12} /> VALIDATED</span></div><div className="preprocess-chips"><span>IQR outlier handling</span><span>Calendar features</span><span>Lag + rolling features</span><span>{summary?.available_features?.length || 0} weather regressors</span></div><div className="table-scroll"><table><thead><tr>{preview.columns.slice(0, 8).map(column => <th key={column}>{column}</th>)}</tr></thead><tbody>{preview.rows.slice(-8).map((row, index) => <tr key={index}>{preview.columns.slice(0, 8).map(column => <td key={column}>{typeof row[column] === 'number' ? formatNumber(row[column]) : String(row[column] ?? '—').slice(0, 24)}</td>)}</tr>)}</tbody></table></div><div className="preview-actions"><span>Prepared fields and detected cadence feed directly into model training.</span><button className="btn-primary" onClick={() => setPage('forecast')}>Configure forecast <span>→</span></button></div></section>}
            </>
          )}

          {page === 'forecast' && (
            <>
              <PageTitle eyebrow="FORECAST STUDIO" title="Turn a time series into an outlook." desc="Every run is linked to its selected dataset, model, horizon and saved evaluation results." />
              <div className="forecast-layout">
                <section className="panel train-panel">
                  <div className="panel-head"><div><div className="eyebrow">EXPERIMENT CONFIGURATION</div><h3>Set up a training run</h3></div><span className={`mini-badge ${selected && summary ? 'success' : ''}`}>{dataLoading ? 'LOADING' : selected && summary ? 'DATA READY' : 'DATA REQUIRED'}</span></div>
                  <label className="field-label" htmlFor="forecast-dataset">ACTIVE DATASET</label>
                  <select id="forecast-dataset" className="form-select" value={selected} disabled={!!busy} onChange={event => { setViewedRunId(''); setSelected(event.target.value); }}><option value="">Choose a dataset</option>{datasets.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select>
                  {summary && <div className="selected-dataset-meta"><b>{formatNumber(summary.rows)} observations</b><span>{formatDate(summary.start)} — {formatDate(summary.end)}</span><span>Detected cadence: {summary.step_label}</span></div>}
                  <label className="field-label" htmlFor="forecast-horizon">FORECAST LENGTH · {requestedHorizonLabel}</label>
                  <div className="horizon-control"><input id="forecast-horizon" type="range" min="1" max={maxHorizon} value={Math.min(horizon,maxHorizon)} disabled={!!busy} onChange={event => setHorizon(Number(event.target.value))} /><input aria-label="Forecast steps" type="number" min="1" max={maxHorizon} disabled={!!busy} value={Math.min(horizon,maxHorizon)} onChange={event => setHorizon(Math.max(1, Math.min(maxHorizon, Number(event.target.value) || 1)))} /><span>of {maxHorizon} steps</span></div>
                  <label className="field-label" htmlFor="forecast-model">MODELS TO TRAIN</label>
                  <select id="forecast-model" className="form-select" value={modelChoice} disabled={!!busy} onChange={event => setModelChoice(event.target.value)}><option value="both">TFT + Prophet</option><option value="tft">Temporal Fusion Transformer</option><option value="prophet">Facebook Prophet</option></select>
                  <div className="model-choice">
                    <ModelChoice title="Temporal Fusion Transformer" description="LSTM encoder, variable selection, attention and quantile outputs" selected={modelChoice !== 'prophet'} color="mint" />
                    <ModelChoice title="Facebook Prophet" description="Trend, detected seasonality and available weather regressors" selected={modelChoice !== 'tft'} color="blue" />
                  </div>
                  <button className="btn-primary full train-button" disabled={!selected || !summary || !!busy || dataLoading} onClick={() => train()}>{busy ? <LoaderCircle className="spin" size={17} /> : <Play size={16} />}{busy ? 'Training models…' : `Train ${modelChoice === 'both' ? 'both models' : modelChoice === 'tft' ? 'TFT' : 'Prophet'}`}</button>
                  <p className="training-note">{summary ? `The output spans ${requestedHorizonLabel}; result timestamps follow this dataset's measured interval.` : 'Import or select a dataset to unlock forecast configuration.'}</p>
                </section>
                <section className="panel train-side">
                  <div className="eyebrow">LIVE DATA CONTEXT</div><h3>{dataset?.name || 'Waiting for a dataset'}</h3>
                  <div className="context-list"><ContextRow label="Rows available" value={formatNumber(summary?.rows)} /><ContextRow label="Sampling interval" value={summary?.step_label || '—'} /><ContextRow label="Weather regressors" value={summary?.available_features?.join(', ') || 'None detected'} /><ContextRow label="Observed outliers" value={formatNumber(summary?.outliers?.demand ?? 0)} /></div>
                  <div className="forecast-callout"><Activity size={17} /><span>New uploads are immediately selectable here. A completed run is saved to history and linked to this dataset.</span></div>
                </section>
              </div>
            </>
          )}

          {page === 'comparison' && (
            <>
              <PageTitle eyebrow="MODEL EVALUATION" title="Compare forecasts on your data." desc={activeRun ? `${dataset?.name || 'Selected dataset'} · run ${activeRun.id?.slice(0, 8)} · ${horizonLabel}` : 'Train a model to generate linked forecast lines and evaluation metrics.'} />
              {activeRun ? <>
                <div className="result-banner"><div><span className="result-indicator" /> SAVED RUN · {formatDateTime(activeRun.created_at)}</div><b>{dataset?.name || 'Dataset'} <span>·</span> {activeRun.horizon_steps || forecastData.length} steps</b><button className="btn-secondary" onClick={() => setPage('forecast')}>New run</button></div>
                {Object.keys(activeRun.errors || {}).length > 0 && <div className="run-errors">{Object.entries(activeRun.errors).map(([name, message]) => <p key={name}><b>{name.toUpperCase()}</b> — {message}</p>)}</div>}
                <div className="dashboard-grid comparison-grid">
                  <section className="panel forecast-panel"><div className="panel-head"><div><div className="eyebrow">FORWARD FORECAST</div><h3>Future demand · {horizonLabel}</h3></div><span className="chart-legend"><i /> MODEL OUTPUT</span></div><div className="chart-wrap">{forecastData.length ? <ResponsiveContainer width="100%" height="100%"><LineChart data={forecastData}><CartesianGrid stroke="#243244" strokeDasharray="3 5" vertical={false} /><XAxis dataKey="time" tick={{ fill: '#7f91a6', fontSize: 10 }} tickLine={false} axisLine={false} interval="preserveStartEnd" /><YAxis tick={{ fill: '#7f91a6', fontSize: 10 }} tickLine={false} axisLine={false} width={54} /><Tooltip contentStyle={{ background: '#101d2b', border: '1px solid #293b4d', borderRadius: 12, color: '#fff' }} /><Legend /><Line connectNulls dataKey="tft" name="TFT" type="monotone" stroke="#72e4c2" strokeWidth={2} dot={false} /><Line connectNulls dataKey="prophet" name="Prophet" type="monotone" stroke="#8db3ff" strokeWidth={2} dot={false} /></LineChart></ResponsiveContainer> : <EmptyChart onClick={() => setPage('forecast')} />}</div></section>
                  <section className="panel metric-panel"><div className="eyebrow">CHRONOLOGICAL HOLDOUT</div><h3>Evaluation metrics</h3><p className="muted">Computed against unseen timestamps from the selected dataset.</p><MetricTable tft={tft} prophet={prophet} unit={summary?.demand_unit || 'demand units'} /></section>
                </div>
                <section className="panel result-details"><div className="panel-head"><div><div className="eyebrow">RUN DETAILS</div><h3>Training and forecast metadata</h3></div></div><div className="detail-grid"><ContextRow label="Dataset rows" value={formatNumber(activeRun.rows)} /><ContextRow label="Requested horizon" value={`${activeRun.horizon_steps || forecastData.length} steps · ${horizonLabel}`} /><ContextRow label="TFT training time" value={tft ? `${formatNumber(tft.training_seconds)} sec` : 'Not run'} /><ContextRow label="Prophet training time" value={prophet ? `${formatNumber(prophet.training_seconds)} sec` : 'Not run'} /></div></section>
              </> : <section className="panel empty-state"><BarChart3 size={28} /><b>No forecast selected</b><span>Select a dataset and train one or both models to see results here.</span><button className="btn-primary" onClick={() => setPage('forecast')}>Open forecast lab</button></section>}
            </>
          )}

          {page === 'history' && (
            <>
              <PageTitle eyebrow="EXPERIMENT ARCHIVE" title="Every run, connected." desc="Run records are saved with their dataset ID, model outputs, evaluation metrics and requested horizon." />
              <div className="section-heading compact"><div><div className="eyebrow">SAVED RESULTS</div><h2>Training history <span className="count-chip">{runs.filter(run => !historyFilter || run.dataset_id === historyFilter).length}</span></h2></div><select className="history-filter" value={historyFilter} onChange={event => setHistoryFilter(event.target.value)}><option value="">All datasets</option>{datasets.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select></div>
              <div className="panel table-panel"><table><thead><tr><th>RUN</th><th>DATASET</th><th>MODELS</th><th>HORIZON</th><th>BEST MAE</th><th>CREATED</th><th /></tr></thead><tbody>
                {runs.filter(run => !historyFilter || run.dataset_id === historyFilter).map(run => {
                  const linkedDataset = datasets.find(item => item.id === run.dataset_id);
                  const scores = [run.results?.tft?.metrics?.mae, run.results?.prophet?.metrics?.mae].filter(value => value != null);
                  return <tr key={run.id}><td><code>{run.id?.slice(0, 8)}</code></td><td>{linkedDataset?.name || run.dataset_id?.slice(0, 8)}</td><td>{[run.results?.tft && 'TFT', run.results?.prophet && 'Prophet'].filter(Boolean).join(' + ') || 'Failed'}</td><td>{run.horizon_steps || run.results?.tft?.future?.length || run.results?.prophet?.future?.length || '—'} steps</td><td>{scores.length ? `${formatNumber(Math.min(...scores))} ${linkedDataset?.demand_unit || 'demand units'}` : '—'}</td><td>{formatDateTime(run.created_at)}</td><td><button className="small-action" onClick={() => chooseRun(run.id)}>Open result</button></td></tr>;
                })}
              </tbody></table>
                {!runs.length && <div className="empty-state"><Clock3 size={26} /><b>No saved runs yet</b><span>Train a model from the Forecast lab. Results will be linked to their source dataset.</span><button className="btn-primary" onClick={() => setPage('forecast')}>Start a run</button></div>}
              </div>
            </>
          )}

          <footer className="footer"><span>PowerCast BD · Research workspace</span><span>{dataset ? `${dataset.name} · ${summary?.step_label || 'cadence loading'}` : 'No dataset selected'}</span><span>Forecasts are experimental, not grid-operational advice.</span></footer>
        </div>
      </main>
      {notice && <div className={`toast ${notice.type}`} role="status">{notice.message}<button onClick={() => setNotice(null)} aria-label="Dismiss notification">×</button></div>}
    </div>
  );
}

function Metric({ icon: Icon, label, value, sub, accent }) {
  return <div className="metric-card"><div className={`metric-icon ${accent}`}><Icon size={18} /></div><div className="metric-label">{label}</div><div className="metric-value">{value}</div><div className="metric-sub">{sub}</div><div className={`metric-spark ${accent}`} /></div>;
}

function ModelTile({ name, short, desc, icon, color, metric }) {
  return <div className="model-tile"><div className={`model-icon ${color}`}>{icon}</div><div className="model-tile-text"><b>{name}</b><small>{desc}</small></div><div className="model-score">{metric != null ? formatNumber(metric) : '—'}<small>MAE</small></div></div>;
}

function ModelChoice({ title, description, selected, color }) {
  return <div className={`model-choice-card ${selected ? 'chosen' : 'not-chosen'}`}><span className={`choice-symbol ${color}`}>{selected ? <Check size={15} /> : <span>—</span>}</span><div><b>{title}</b><small>{description}</small></div></div>;
}

function ContextRow({ label, value }) {
  return <div className="context-row"><span>{label}</span><b>{value ?? '—'}</b></div>;
}

function DemandChart({ data, unit }) {
  return <ResponsiveContainer width="100%" height="100%"><AreaChart data={data}><defs><linearGradient id="demandFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#67dfbb" stopOpacity=".26" /><stop offset="100%" stopColor="#67dfbb" stopOpacity="0" /></linearGradient></defs><CartesianGrid stroke="#243244" strokeDasharray="3 5" vertical={false} /><XAxis dataKey="time" tick={{ fill: '#7f91a6', fontSize: 10 }} tickLine={false} axisLine={false} interval="preserveStartEnd" /><YAxis tick={{ fill: '#7f91a6', fontSize: 10 }} tickLine={false} axisLine={false} width={54} /><Tooltip contentStyle={{ background: '#101d2b', border: '1px solid #293b4d', borderRadius: 12, color: '#fff' }} /><Area type="monotone" dataKey="demand" name={`Demand (${unit})`} stroke="#72e4c2" strokeWidth={2} fill="url(#demandFill)" /></AreaChart></ResponsiveContainer>;
}

function MetricTable({ tft, prophet, unit }) {
  const metrics = ['mae', 'rmse', 'mape', 'r2'];
  return <div className="metric-table"><div className="metric-table-row metric-table-head"><span>METRIC</span><span>TFT</span><span>PROPHET</span></div>{metrics.map(metric => <div className="metric-table-row" key={metric}><b>{metric.toUpperCase()}</b><span>{tft?.metrics?.[metric] == null ? '—' : `${formatNumber(tft.metrics[metric])}${metric === 'mape' ? '%' : metric === 'r2' ? '' : ` ${unit}`}`}</span><span>{prophet?.metrics?.[metric] == null ? '—' : `${formatNumber(prophet.metrics[metric])}${metric === 'mape' ? '%' : metric === 'r2' ? '' : ` ${unit}`}`}</span></div>)}</div>;
}

function EmptyChart({ onClick, loading }) {
  return <div className="chart-empty"><Activity size={27} /><b>{loading ? 'Loading selected series…' : 'No demand series loaded'}</b><span>{loading ? 'Fetching this dataset profile and preview.' : 'Choose or import a dataset to see its actual demand timeline.'}</span>{onClick && !loading && <button onClick={onClick}>Go to datasets →</button>}</div>;
}

function PageTitle({ eyebrow, title, desc }) {
  return <div className="page-title"><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p>{desc}</p></div>;
}

export default App;
