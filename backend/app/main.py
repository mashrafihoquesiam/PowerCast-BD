import os, uuid, json, traceback, csv
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional
import pandas as pd
from fastapi import FastAPI, UploadFile, File, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool
from .database import db, ping_db
from .processing import prepare_data, standardize_columns
from .models import train_tft, train_prophet, _forecast_timing

UPLOAD_DIR=Path(os.getenv('UPLOAD_DIR','./uploads')); UPLOAD_DIR.mkdir(parents=True,exist_ok=True)
app=FastAPI(title='PowerCast BD API',version='1.0.0',description='Bangladesh electricity demand forecasting using TFT and Prophet')
origins=os.getenv('CORS_ORIGINS','http://localhost:5173').split(',')
app.add_middleware(CORSMiddleware,allow_origins=origins,allow_credentials=True,allow_methods=['*'],allow_headers=['*'])

def clean_doc(doc):
    if not doc: return None
    doc['_id']=str(doc.get('_id',''))
    return doc

def infer_demand_unit(columns):
    for column in columns:
        normalized=str(column).lower().replace(' ','').replace('_','')
        if not any(term in normalized for term in ['demand','load','generation','electricity']):
            continue
        for unit in ['mwh','kwh','gwh','mw','kw','gw']:
            if unit in normalized:
                return unit.upper()
    return 'demand units'

def read_dataset(dataset_id):
    p=UPLOAD_DIR/f'{dataset_id}.csv'
    if not p.exists(): raise HTTPException(404,'Dataset not found. Upload a dataset first.')
    try: return pd.read_csv(p)
    except Exception as e: raise HTTPException(400,f'Could not read dataset: {e}')

def parse_upload(raw, ext):
    import io
    if ext in ['.xlsx','.xls']:
        frame=pd.read_excel(io.BytesIO(raw))
    else:
        sample=raw[:8192].decode('utf-8-sig',errors='replace')
        try: delimiter=csv.Sniffer().sniff(sample,delimiters=',;\t|').delimiter
        except csv.Error: delimiter=','
        frame=pd.read_csv(io.BytesIO(raw),sep=delimiter)
    demand_unit=infer_demand_unit(frame.columns)
    return standardize_columns(frame.copy()),demand_unit

@app.get('/api/health')
async def health(): return {'status':'ok','service':'PowerCast BD API','database':'connected' if await ping_db() else 'disconnected'}

@app.get('/api/datasets')
async def list_datasets():
    docs=await db.datasets.find({}, {'_id':0,'id':1,'name':1,'rows':1,'columns':1,'start':1,'end':1,'uploaded_at':1,'source':1,'is_demo':1,'demand_unit':1}).sort('uploaded_at',-1).to_list(100)
    return [clean_doc(d) for d in docs]

@app.post('/api/datasets/upload')
async def upload_dataset(file: UploadFile=File(...)):
    name=file.filename or 'dataset.csv'; ext=Path(name).suffix.lower()
    if ext not in ['.csv','.xlsx','.xls']: raise HTTPException(400,'Only CSV, XLSX and XLS files are supported.')
    raw=await file.read()
    if len(raw)>50*1024*1024: raise HTTPException(413,'Maximum upload size is 50 MB.')
    try:
        normalized,demand_unit=await run_in_threadpool(parse_upload,raw,ext)
    except Exception as e:
        raise HTTPException(400,str(e))
    did=str(uuid.uuid4()); path=UPLOAD_DIR/f'{did}.csv'
    try:
        normalized.to_csv(path,index=False)
    except Exception as e:
        raise HTTPException(500,f'Could not store the validated dataset: {e}')
    doc={'id':did,'name':name,'rows':int(len(normalized)),'columns':list(normalized.columns),'start':normalized.datetime.min().isoformat(),'end':normalized.datetime.max().isoformat(),'uploaded_at':datetime.now(timezone.utc).isoformat(),'source':'user upload','is_demo':False,'demand_unit':demand_unit}
    try:
        await db.datasets.insert_one(doc.copy())
    except Exception as e:
        path.unlink(missing_ok=True)
        raise HTTPException(503,f'Dataset validated, but could not save its database record: {e}')
    return doc

@app.post('/api/datasets/demo')
async def load_demo():
    # Clearly-labelled synthetic hourly data for trying the application before importing real records.
    import numpy as np
    did='demo-bangladesh-hourly'; p=UPLOAD_DIR/f'{did}.csv'
    if not p.exists():
        rng=np.random.default_rng(21); dates=pd.date_range('2024-01-01',periods=24*180,freq='h')
        hour=dates.hour.to_numpy(); doy=dates.dayofyear.to_numpy()
        temp=27+5*np.sin(2*np.pi*(doy-90)/365)+3*np.sin(2*np.pi*(hour-14)/24)+rng.normal(0,1,len(dates))
        humidity=72-0.65*(temp-27)+rng.normal(0,4,len(dates)); pressure=1008+rng.normal(0,2,len(dates))
        demand=8200+1150*np.sin(2*np.pi*(hour-8)/24)+450*np.sin(2*np.pi*doy/365)+110*(temp-27)+rng.normal(0,180,len(dates))
        pd.DataFrame({'datetime':dates,'temperature':temp,'humidity':humidity,'pressure':pressure,'demand':demand}).to_csv(p,index=False)
    frame=pd.read_csv(p,parse_dates=['datetime'])
    doc={'id':did,'name':'Bangladesh Hourly Demo (SYNTHETIC)','rows':len(frame),'columns':list(frame.columns),'start':frame.datetime.min().isoformat(),'end':frame.datetime.max().isoformat(),'uploaded_at':datetime.now(timezone.utc).isoformat(),'source':'Generated synthetic demonstration data — not official PGCB data','is_demo':True,'demand_unit':'MW'}
    await db.datasets.update_one({'id':did},{'$set':doc},upsert=True)
    return doc

@app.get('/api/datasets/{dataset_id}/preview')
async def preview(dataset_id:str):
    df=await run_in_threadpool(read_dataset,dataset_id)
    try: prepared,outliers=await run_in_threadpool(prepare_data,df)
    except Exception as e: raise HTTPException(400,str(e))
    rows=prepared.tail(100).replace({float('nan'):None}).to_dict('records')
    for r in rows:
        for k,v in list(r.items()):
            if hasattr(v,'isoformat'): r[k]=v.isoformat()
            elif hasattr(v,'item'): r[k]=v.item()
    return {'columns':list(prepared.columns),'rows':rows,'total_rows':len(prepared),'outliers':outliers,'start':prepared.datetime.min().isoformat(),'end':prepared.datetime.max().isoformat(),'features':['hour','day_of_week','month','quarter','day_of_month','day_of_year','week_of_year','year','lag_4','rolling_mean_24']}

@app.get('/api/datasets/{dataset_id}/summary')
async def summary(dataset_id:str):
    df=await run_in_threadpool(read_dataset,dataset_id)
    try: df,outliers=await run_in_threadpool(prepare_data,df)
    except Exception as e: raise HTTPException(400,str(e))
    _,step_label,horizon_label,step_seconds,*_=_forecast_timing(df)
    recent=df.tail(24*14)
    correlations={}
    for column in ['temperature','humidity','pressure']:
        if column in df and df[column].nunique(dropna=True)>1:
            correlation=df['demand'].corr(df[column])
            if pd.notna(correlation): correlations[column]=round(float(correlation),3)
    dataset_doc=await db.datasets.find_one({'id':dataset_id},{'_id':0,'demand_unit':1})
    demand_unit=(dataset_doc or {}).get('demand_unit','demand units')
    tft_max_horizon=min(168,max(0,(len(df)-48)//2))
    prophet_max_horizon=min(168,len(df)//2)
    return {'rows':len(df),'start':df.datetime.min().isoformat(),'end':df.datetime.max().isoformat(),'mean_demand':round(float(df.demand.mean()),2),'max_demand':round(float(df.demand.max()),2),'min_demand':round(float(df.demand.min()),2),'std_demand':round(float(df.demand.std()),2),'outliers':outliers,'step_label':step_label,'step_seconds':step_seconds,'horizon_label':horizon_label,'max_forecast_steps':tft_max_horizon,'prophet_max_forecast_steps':prophet_max_horizon,'demand_unit':demand_unit,'available_features':[c for c in ['temperature','humidity','pressure'] if c in df and df[c].nunique(dropna=True)>1],'correlations':correlations,'hourly':recent.groupby(recent.datetime.dt.strftime('%Y-%m-%d %H:%M'))['demand'].mean().reset_index().rename(columns={'datetime':'time'}).to_dict('records')}

@app.post('/api/train/{dataset_id}/{model_name}')
async def train(dataset_id:str,model_name:str,horizon:int=Query(default=24,ge=1,le=168)):
    if model_name not in ['tft','prophet','both']: raise HTTPException(400,'Model must be tft, prophet or both.')
    raw=await run_in_threadpool(read_dataset,dataset_id)
    try: df,outliers=await run_in_threadpool(prepare_data,raw)
    except Exception as e: raise HTTPException(400,str(e))
    tft_max_horizon=min(168,max(0,(len(df)-48)//2))
    prophet_max_horizon=min(168,len(df)//2)
    if model_name in ['tft','both'] and horizon>tft_max_horizon:
        raise HTTPException(422,f'TFT requires at least {48+2*horizon} rows for a {horizon}-step forecast; this dataset has {len(df)}. Maximum supported horizon: {tft_max_horizon} steps.')
    if model_name=='prophet' and horizon>prophet_max_horizon:
        raise HTTPException(422,f'Prophet requires at least {2*horizon} rows for a {horizon}-step forecast; this dataset has {len(df)}. Maximum supported horizon: {prophet_max_horizon} steps.')
    results={}; errors={}
    if model_name in ['tft','both']:
        try: results['tft']=await run_in_threadpool(train_tft,df,epochs=5,horizon=horizon)
        except Exception as e: errors['tft']=str(e)
    if model_name in ['prophet','both']:
        try: results['prophet']=await run_in_threadpool(train_prophet,df,horizon=horizon)
        except Exception as e: errors['prophet']=str(e)
    if not results: raise HTTPException(500,'All model runs failed: '+json.dumps(errors))
    record={'id':str(uuid.uuid4()),'dataset_id':dataset_id,'created_at':datetime.now(timezone.utc).isoformat(),'results':results,'errors':errors,'outliers':outliers,'rows':len(df),'horizon_steps':horizon}
    await db.runs.insert_one(record.copy())
    return record

@app.get('/api/runs')
async def runs(dataset_id:Optional[str]=None):
    query={'dataset_id':dataset_id} if dataset_id else {}
    docs=await db.runs.find(query).sort('created_at',-1).to_list(50)
    for d in docs: d.pop('_id',None)
    return docs

@app.get('/api/runs/{run_id}')
async def run_detail(run_id:str):
    doc=await db.runs.find_one({'id':run_id},{'_id':0})
    if not doc: raise HTTPException(404,'Run not found')
    return doc

@app.delete('/api/datasets/{dataset_id}')
async def delete_dataset(dataset_id:str):
    if dataset_id=='demo-bangladesh-hourly': raise HTTPException(400,'The demo dataset cannot be deleted.')
    result=await db.datasets.delete_one({'id':dataset_id})
    p=UPLOAD_DIR/f'{dataset_id}.csv'
    if p.exists(): p.unlink()
    await db.runs.delete_many({'dataset_id':dataset_id})
    if not result.deleted_count: raise HTTPException(404,'Dataset not found')
    return {'deleted':True}
