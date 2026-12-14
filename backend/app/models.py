import os, time, json
from pathlib import Path
import numpy as np
import pandas as pd
from sklearn.preprocessing import StandardScaler
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score

try:
    import torch
    from torch import nn
    TORCH_OK = True
except Exception:
    TORCH_OK = False
try:
    import prophet
    from prophet import Prophet
    PROPHET_OK = True
except Exception:
    PROPHET_OK = False

FEATURES = ['temperature','humidity','pressure','hour','day_of_week','month','quarter','day_of_month','day_of_year','week_of_year','year','lag_4','rolling_mean_24']

def metrics(y, pred):
    y=np.asarray(y,dtype=float); pred=np.asarray(pred,dtype=float)
    denom=np.where(np.abs(y)<1e-8, np.nan, np.abs(y))
    mape=float(np.nanmean(np.abs((y-pred)/denom))*100)
    return {'mape':round(mape,4),'mse':round(float(mean_squared_error(y,pred)),4),'rmse':round(float(np.sqrt(mean_squared_error(y,pred))),4),'mae':round(float(mean_absolute_error(y,pred)),4),'r2':round(float(r2_score(y,pred)),4) if len(y)>1 else 0.0}

def _forecast_timing(df, horizon=24):
    timestamps=pd.to_datetime(df['datetime'],errors='coerce').dropna().sort_values()
    intervals=timestamps.diff().dropna()
    intervals=intervals[intervals>pd.Timedelta(0)]
    if intervals.empty: raise ValueError('Could not infer a positive time interval from the dataset.')
    step=intervals.median()
    future_dates=pd.date_range(timestamps.iloc[-1]+step,periods=horizon,freq=step)
    if step>=pd.Timedelta(days=1):
        step_value=step/pd.Timedelta(days=1); step_unit='day'
    elif step>=pd.Timedelta(hours=1):
        step_value=step/pd.Timedelta(hours=1); step_unit='hour'
    else:
        step_value=step/pd.Timedelta(minutes=1); step_unit='minute'
    step_text=f'{step_value:g} {step_unit}'+('s' if step_value!=1 else '')
    duration=step*horizon
    if duration>=pd.Timedelta(days=1):
        horizon_value=duration/pd.Timedelta(days=1); horizon_unit='day'
    elif duration>=pd.Timedelta(hours=1):
        horizon_value=duration/pd.Timedelta(hours=1); horizon_unit='hour'
    else:
        horizon_value=duration/pd.Timedelta(minutes=1); horizon_unit='minute'
    horizon_text=f'{horizon_value:g} {horizon_unit}'+('s' if horizon_value!=1 else '')
    span=timestamps.iloc[-1]-timestamps.iloc[0]
    return future_dates,step_text,horizon_text,step.total_seconds(),step<pd.Timedelta(days=1),span>=pd.Timedelta(days=14),span>=pd.Timedelta(days=730)

def _configure_prophet_cmdstan():
    import cmdstanpy
    from prophet.models import CmdStanPyBackend
    bundled=Path(prophet.__file__).parent/'stan_model'/f'cmdstan-{CmdStanPyBackend.CMDSTAN_VERSION}'
    if bundled.exists() and not any((bundled/name).is_file() for name in ['makefile','Makefile']):
        try:
            installed=Path(cmdstanpy.cmdstan_path())
        except ValueError as exc:
            raise RuntimeError('Prophet needs CmdStan. Install it with `python -m cmdstanpy.install_cmdstan --version 2.37.0 --cores 2`.') from exc
        CmdStanPyBackend.CMDSTAN_VERSION=installed.name.removeprefix('cmdstan-')

if TORCH_OK:
    class GRN(nn.Module):
        def __init__(self, d, dropout=.1):
            super().__init__(); self.fc1=nn.Linear(d,d); self.fc2=nn.Linear(d,d); self.gate=nn.Linear(d,d); self.norm=nn.LayerNorm(d); self.drop=nn.Dropout(dropout)
        def forward(self,x):
            z=torch.nn.functional.elu(self.fc1(x)); z=self.drop(self.fc2(z)); g=torch.sigmoid(self.gate(z)); return self.norm(x+g*z)
    class VariableSelection(nn.Module):
        def __init__(self,n,d):
            super().__init__(); self.transforms=nn.ModuleList([nn.Sequential(nn.Linear(1,d),nn.ELU(),GRN(d)) for _ in range(n)]); self.weights=nn.Sequential(nn.Linear(n,n),nn.Softmax(dim=-1))
        def forward(self,x):
            # x: batch, seq, features
            w=self.weights(x); parts=torch.stack([net(x[...,i:i+1]) for i,net in enumerate(self.transforms)],dim=-2)
            return (parts*w.unsqueeze(-1)).sum(dim=-2)
    class CompactTFT(nn.Module):
        def __init__(self,n_features,hidden=64,horizon=24):
            super().__init__(); self.vsn=VariableSelection(n_features,hidden); self.encoder=nn.LSTM(hidden,hidden,num_layers=2,batch_first=True,dropout=.1); self.attn=nn.MultiheadAttention(hidden,4,batch_first=True,dropout=.1); self.grn=GRN(hidden); self.head=nn.Linear(hidden,horizon*3); self.horizon=horizon
        def forward(self,x):
            z=self.vsn(x); z,_=self.encoder(z); a,_=self.attn(z,z,z,need_weights=False); z=self.grn(z+a); return self.head(z[:,-1]).view(-1,self.horizon,3)

def _make_windows(x,y,lookback=48,horizon=24,max_windows=None):
    xs=[]; ys=[]
    starts=np.arange(lookback,len(x)-horizon+1)
    if max_windows is not None and len(starts)>max_windows:
        starts=np.linspace(starts[0],starts[-1],max_windows,dtype=int)
    for i in starts: xs.append(x[i-lookback:i]); ys.append(y[i:i+horizon])
    return np.asarray(xs,dtype=np.float32),np.asarray(ys,dtype=np.float32)

def train_tft(df, epochs=5, horizon=24):
    if not TORCH_OK: raise RuntimeError('PyTorch is not installed. Install backend requirements first.')
    start=time.time(); torch.manual_seed(42); torch.set_num_threads(max(1,min(4,os.cpu_count() or 1)))
    lookback=48
    horizon=max(1,int(horizon))
    if len(df)<lookback+2*horizon:
        raise ValueError(f'TFT needs at least {lookback+2*horizon} rows for a {horizon}-step forecast; this dataset has {len(df)}.')
    future_dates,step_label,horizon_label,step_seconds,_,_,_=_forecast_timing(df,horizon)
    feat=FEATURES
    X=df[feat].astype(float).values; y=df['demand'].astype(float).values
    split=min(max(lookback+horizon,int(len(df)*.9)),len(df)-horizon)
    xs=StandardScaler(); ys=StandardScaler(); Xs=xs.fit(X[:split]); Xs=xs.transform(X); ys.fit(y[:split].reshape(-1,1)); yn=ys.transform(y.reshape(-1,1)).ravel()
    xtr,ytr=_make_windows(Xs[:split],yn[:split],lookback,horizon,max_windows=2048); xte,yte=_make_windows(Xs[max(0,split-lookback):],yn[max(0,split-lookback):],lookback,horizon)
    if len(xtr)<1 or len(xte)<1: raise ValueError('Not enough rows for the selected forecast horizon. Upload a larger dataset or reduce the horizon.')
    device='cuda' if torch.cuda.is_available() else 'cpu'; model=CompactTFT(len(feat),64,horizon).to(device); opt=torch.optim.Adam(model.parameters(),lr=.001)
    tx=torch.tensor(xtr,device=device); ty=torch.tensor(ytr,device=device); q=torch.tensor([.1,.5,.9],device=device).view(1,1,3)
    model.train(); batch= min(32,len(tx))
    for ep in range(max(1,min(int(epochs),30))):
        order=torch.randperm(len(tx),device=device)
        for ix in order.split(batch):
            opt.zero_grad(); out=model(tx[ix]); target=ty[ix].unsqueeze(-1); err=target-out; loss=torch.maximum(q*err,(q-1)*err).mean(); loss.backward(); torch.nn.utils.clip_grad_norm_(model.parameters(),1.0); opt.step()
    model.eval(); predictions=[]
    with torch.no_grad():
        for batch_start in range(0,len(xte),256):
            vx=torch.tensor(xte[batch_start:batch_start+256],device=device)
            predictions.append(model(vx).cpu().numpy()[:,:,1])
    out=np.concatenate(predictions,axis=0)
    pred=ys.inverse_transform(out.reshape(-1,1)).reshape(out.shape); actual=ys.inverse_transform(yte.reshape(-1,1)).reshape(yte.shape)
    yflat=actual.reshape(-1); pflat=pred.reshape(-1)
    last_x=torch.tensor(Xs[-lookback:].reshape(1,lookback,len(feat)),dtype=torch.float32,device=device)
    with torch.no_grad(): future_n=model(last_x).cpu().numpy()[0]
    future=ys.inverse_transform(future_n.reshape(-1,1)).reshape(horizon,3)
    return {'metrics':metrics(yflat,pflat),'actual':actual[-1].round(2).tolist(),'predicted':pred[-1].round(2).tolist(),'future':future[:,1].round(2).tolist(),'lower':future[:,0].round(2).tolist(),'upper':future[:,2].round(2).tolist(),'future_times':[d.isoformat() for d in future_dates],'step_label':step_label,'step_seconds':step_seconds,'horizon_label':horizon_label,'training_seconds':round(time.time()-start,2),'model':'TFT','test_points':int(len(yflat)),'device':device}

def train_prophet(df, horizon=24):
    if not PROPHET_OK: raise RuntimeError('Prophet is not installed. Install backend requirements first.')
    _configure_prophet_cmdstan()
    start=time.time(); data=df.copy(); horizon=max(1,int(horizon))
    if len(data)<max(48,2*horizon):
        raise ValueError(f'Prophet needs at least {max(48,2*horizon)} rows for a {horizon}-step forecast; this dataset has {len(data)}.')
    split=min(max(48,int(len(data)*.9)),len(data)-horizon)
    future_dates,step_label,horizon_label,step_seconds,daily,weekly,yearly=_forecast_timing(data,horizon)
    train=data.iloc[:split]; test=data.iloc[split:]
    regressors=[c for c in ['temperature','humidity','pressure'] if data[c].nunique(dropna=True)>1]
    tr=pd.DataFrame({'ds':train.datetime,'y':train.demand})
    te=pd.DataFrame({'ds':test.datetime,'y':test.demand})
    for c in regressors: tr[c]=train[c].values; te[c]=test[c].values
    model=Prophet(growth='linear',changepoint_prior_scale=.05,seasonality_prior_scale=10,interval_width=.95,daily_seasonality=daily,weekly_seasonality=weekly,yearly_seasonality=yearly)
    for c in regressors: model.add_regressor(c)
    model.fit(tr); forecast=model.predict(te[['ds']+regressors]); pred=forecast.yhat.values; actual=te.y.values
    fut=pd.DataFrame({'ds':future_dates})
    for c in regressors: fut[c]=float(data[c].tail(24).mean())
    ff=model.predict(fut)
    components={c:forecast[c].tail(horizon).round(2).tolist() for c in ['trend','daily','weekly','yearly'] if c in forecast}
    return {'metrics':metrics(actual,pred),'actual':actual[-horizon:].round(2).tolist(),'predicted':pred[-horizon:].round(2).tolist(),'future':ff.yhat.round(2).tolist(),'lower':ff.yhat_lower.round(2).tolist(),'upper':ff.yhat_upper.round(2).tolist(),'future_times':[d.isoformat() for d in future_dates],'step_label':step_label,'step_seconds':step_seconds,'horizon_label':horizon_label,'training_seconds':round(time.time()-start,2),'model':'Prophet','test_points':int(len(actual)),'components':components}
