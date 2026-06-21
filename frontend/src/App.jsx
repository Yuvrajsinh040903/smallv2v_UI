import React, { useState, useEffect } from 'react';
import { Play, Layers, History, Settings, FileText, CheckCircle, AlertTriangle, RefreshCw, Plus } from 'lucide-react';
import E2EFlow from './components/E2EFlow';
import StepFlow from './components/StepFlow';
import Console from './components/Console';

function App() {
  const [activeTab, setActiveTab] = useState('e2e'); // e2e or step
  const [jobs, setJobs] = useState([]);
  const [activeJob, setActiveJob] = useState(null);
  const [sysConfig, setSysConfig] = useState(null);
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [showLogs, setShowLogs] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [hasMore, setHasMore] = useState(true);

  const host = window.location.host.includes('localhost') || window.location.host.includes('5173') ? 'localhost:8000' : window.location.host;

  useEffect(() => {
    let timerId = null;
    if (activeJob && activeJob.status === 'running') {
      timerId = setInterval(() => {
        setNow(Date.now());
      }, 1000);
    } else {
      setNow(Date.now());
    }
    return () => {
      if (timerId) clearInterval(timerId);
    };
  }, [activeJob?.id, activeJob?.status]);

  const getProgressAndEta = (job) => {
    if (!job) return { percent: 0, eta: '' };
    if (job.status === 'pending') return { percent: 0, eta: 'Ready to start' };
    if (job.status === 'completed') return { percent: 100, eta: 'Finished' };
    if (job.status === 'failed') return { percent: 0, eta: 'Execution failed' };

    const isE2E = job.current_step === 'e2e';
    
    if (isE2E) {
      const totalExpected = job.config?.run_latentsync ? 105 : 70;
      const startStr = job.steps?.step1?.started_at || job.created_at;
      const startTime = startStr ? new Date(startStr).getTime() : now;
      const elapsed = Math.max(0, Math.floor((now - startTime) / 1000));
      
      let percent = Math.round((elapsed / totalExpected) * 100);
      percent = Math.min(95, Math.max(5, percent));
      
      const remaining = Math.max(1, totalExpected - elapsed);
      
      let stepText = '';
      if (elapsed < 15) {
        stepText = 'Step 1/4: Transcription (ASR)';
      } else if (elapsed < 20) {
        stepText = 'Step 2/4: LLM formatting';
      } else if (elapsed < 25) {
        stepText = 'Step 3/4: Subtitle Translation';
      } else {
        stepText = 'Step 4/4: TTS & Lip-sync synthesis';
      }
      
      return {
        percent,
        eta: `${stepText} ~${remaining}s remaining (Estimated: ${totalExpected}s total)`
      };
    } else {
      const curStep = job.current_step;
      if (!curStep) return { percent: 0, eta: 'Ready' };
      
      const stepConfig = {
        step1: { name: 'ASR Transcription', duration: 15 },
        step2: { name: 'LLM formatting', duration: 5 },
        step3: { name: 'Translation', duration: 5 },
        step4: { name: 'TTS & Lip-sync', duration: job.config?.run_latentsync ? 80 : 45 }
      };
      
      const configInfo = stepConfig[curStep] || { name: 'Execution', duration: 10 };
      const startStr = job.steps?.[curStep]?.started_at;
      const startTime = startStr ? new Date(startStr).getTime() : now;
      const elapsed = Math.max(0, Math.floor((now - startTime) / 1000));
      
      let percent = Math.round((elapsed / configInfo.duration) * 100);
      percent = Math.min(95, Math.max(5, percent));
      
      const remaining = Math.max(1, configInfo.duration - elapsed);
      return {
        percent,
        eta: `Running ${configInfo.name} ~${remaining}s remaining (Estimated: ${configInfo.duration}s)`
      };
    }
  };

  // 1. Fetch system configs on mount
  useEffect(() => {
    const fetchConfig = async () => {
      try {
        const res = await fetch(`http://${host}/api/config`);
        const data = await res.json();
        setSysConfig(data);
      } catch (err) {
        console.error('Failed to fetch config:', err);
      } finally {
        setLoadingConfig(false);
      }
    };

    fetchConfig();
    fetchJobs(true); // Pass true to fetch the first 5 records on mount
  }, []);

  // 2. Fetch jobs list (paginated)
  const fetchJobs = async (reset = false) => {
    try {
      const currentSkip = reset ? 0 : jobs.length;
      const limit = 5;
      const res = await fetch(`http://${host}/api/jobs?limit=${limit}&skip=${currentSkip}`);
      const data = await res.json();
      
      if (reset) {
        setJobs(data);
        setHasMore(data.length === limit);
        
        // If we don't have an active job, select the latest one
        if (data.length > 0 && !activeJob) {
          setActiveJob(data[0]);
        }
      } else {
        setJobs(prevJobs => {
          const updated = [...prevJobs];
          data.forEach(newJob => {
            if (!updated.some(j => j.id === newJob.id)) {
              updated.push(newJob);
            }
          });
          return updated;
        });
        setHasMore(data.length === limit);
      }
    } catch (err) {
      console.error('Failed to fetch jobs:', err);
    }
  };

  // 3. Poll active job status if running or pending
  useEffect(() => {
    let intervalId = null;
    if (activeJob && (activeJob.status === 'running' || activeJob.status === 'pending')) {
      const pollJob = async () => {
        try {
          const res = await fetch(`http://${host}/api/jobs/${activeJob.id}`);
          if (res.ok) {
            const data = await res.json();
            setActiveJob(data);
            
            // Update jobs list as well
            setJobs(prevJobs => 
              prevJobs.map(j => j.id === data.id ? data : j)
            );

            if (data.status !== 'running' && data.status !== 'pending') {
              clearInterval(intervalId);
              // Refresh full history list to ensure it's up to date
              fetchJobs(true);
            }
          }
        } catch (err) {
          console.error('Failed to poll job:', err);
        }
      };

      intervalId = setInterval(pollJob, 2000);
    }

    return () => {
      if (intervalId) clearInterval(intervalId);
    };
  }, [activeJob?.id, activeJob?.status]);

  const handleJobCreated = (newJob) => {
    setActiveJob(newJob);
    // Add to top of list if not already there
    setJobs(prev => {
      const exists = prev.some(j => j.id === newJob.id);
      if (exists) {
        return prev.map(j => j.id === newJob.id ? newJob : j);
      }
      return [newJob, ...prev];
    });
  };

  const handleCreateEmptyJob = async () => {
    try {
      const formData = new FormData();
      formData.append('asr_backend', 'eleven');
      formData.append('translate_engine', 'ssmt');
      formData.append('source_lang', 'eng');
      formData.append('target_lang', 'hin');
      formData.append('tts_gender', 'female');
      formData.append('combine_threshold', '4');

      const res = await fetch(`http://${host}/api/jobs`, {
        method: 'POST',
        body: formData,
      });

      if (res.ok) {
        const data = await res.json();
        handleJobCreated(data);
        alert(`New Manual Run created: Job ${data.id}`);
      }
    } catch (err) {
      alert(`Failed to create manual job: ${err.message}`);
    }
  };

  const getJobStatusBadge = (status) => {
    switch (status) {
      case 'completed':
        return <span className="step-status-text completed" style={{ fontSize: '0.7rem' }}><CheckCircle size={10} style={{ marginRight: '0.1rem' }} /> Done</span>;
      case 'failed':
        return <span className="step-status-text failed" style={{ fontSize: '0.7rem' }}><AlertTriangle size={10} style={{ marginRight: '0.1rem' }} /> Failed</span>;
      case 'running':
        return <span className="step-status-text running" style={{ fontSize: '0.7rem' }}><RefreshCw className="spin" size={10} style={{ marginRight: '0.1rem' }} /> Running</span>;
      default:
        return <span className="step-status-text pending" style={{ fontSize: '0.7rem' }}>Pending</span>;
    }
  };

  return (
    <div className="app-container">
      {/* Header */}
      <header className="header">
        <div>
          <div className="header-title-group">
            <div className="header-logo">V2V</div>
            <h2>Video-to-Video Translation Portal</h2>
          </div>
          <p className="header-subtitle">Translate speech in videos with sub-word alignment and neural lip-sync</p>
        </div>
        
        {/* Navigation Tabs */}
        <div className="tabs-container">
          <button 
            className={`tab-btn ${activeTab === 'e2e' ? 'active' : ''}`}
            onClick={() => setActiveTab('e2e')}
          >
            <Layers size={16} /> Direct E2E Translation
          </button>
          <button 
            className={`tab-btn ${activeTab === 'step' ? 'active' : ''}`}
            onClick={() => setActiveTab('step')}
          >
            <Settings size={16} /> Step-by-Step Execution
          </button>
        </div>
      </header>

      {/* Main Grid */}
      <div className="main-grid">
        {/* Left Column: Forms */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '2rem' }}>
          {/* Progress Bar (Visible when running, pending, completed, or failed) */}
          {activeJob && (activeJob.status === 'running' || activeJob.status === 'pending' || activeJob.status === 'completed' || activeJob.status === 'failed') && (
            <div className="card" style={{ padding: '1.25rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.5rem', fontSize: '0.9rem' }}>
                <span style={{ fontWeight: 600 }}>Translation Progress ({getProgressAndEta(activeJob).percent}%)</span>
                <span className="text-muted">{getProgressAndEta(activeJob).eta}</span>
              </div>
              <div className="progress-bar-bg" style={{ background: 'rgba(255, 255, 255, 0.05)', height: '10px', borderRadius: '5px', overflow: 'hidden' }}>
                <div 
                  className="progress-bar-fill" 
                  style={{ 
                    width: `${getProgressAndEta(activeJob).percent}%`, 
                    background: activeJob.status === 'failed' ? 'var(--color-danger)' : 'linear-gradient(90deg, var(--color-primary), var(--color-secondary))', 
                    height: '100%', 
                    borderRadius: '5px',
                    transition: 'width 0.4s ease-in-out',
                    boxShadow: activeJob.status === 'failed' ? 'none' : '0 0 8px var(--color-primary)'
                  }} 
                />
              </div>
            </div>
          )}

          {activeTab === 'e2e' ? (
            <E2EFlow 
              onJobCreated={handleJobCreated} 
              activeJob={activeJob}
              sysConfig={sysConfig}
            />
          ) : (
            <StepFlow 
              activeJob={activeJob} 
              onJobUpdated={handleJobCreated}
              sysConfig={sysConfig}
            />
          )}

          {/* Collapsible Console Accordion */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            <button 
              className="btn btn-secondary flex-row" 
              style={{ alignSelf: 'flex-start', width: 'auto', padding: '0.5rem 1rem', fontSize: '0.9rem', gap: '0.5rem' }}
              onClick={() => setShowLogs(!showLogs)}
            >
              <span>{showLogs ? 'Hide Logs ▲' : 'Show Logs ▼'}</span>
            </button>
            {showLogs && (
              <Console 
                jobId={activeJob?.id} 
                isRunning={activeJob?.status === 'running'}
              />
            )}
          </div>
        </div>

        {/* Right Column: Run History */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '2rem' }}>
          <div className="card">
            <div className="card-title" style={{ justifyContent: 'space-between', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.75rem' }}>
              <div className="flex-row">
                <History size={18} className="text-primary" />
                <span>Execution History</span>
              </div>
              <button 
                className="btn btn-secondary flex-row" 
                style={{ width: 'auto', padding: '0.3rem 0.6rem', fontSize: '0.8rem' }}
                onClick={handleCreateEmptyJob}
                title="Create Empty Job for Step-by-Step runs"
              >
                <Plus size={12} /> New Manual
              </button>
            </div>
            
            <div className="history-list">
              {jobs.map(job => (
                <div 
                  key={job.id} 
                  className={`history-item ${activeJob?.id === job.id ? 'active' : ''}`}
                  onClick={() => setActiveJob(job)}
                >
                  <div className="history-item-details">
                    <span className="history-item-title">{job.video_name}</span>
                    <span className="history-item-meta">
                      ID: {job.id} &bull; {new Date(job.created_at).toLocaleString()}
                    </span>
                  </div>
                  <div>
                    {getJobStatusBadge(job.status)}
                  </div>
                </div>
              ))}
              {jobs.length === 0 && (
                <div style={{ textAlign: 'center', padding: '2rem' }} className="text-muted">
                  No execution runs found
                </div>
              )}
            </div>
            {hasMore && (
              <div style={{ padding: '0.75rem', display: 'flex', justifyContent: 'center', borderTop: '1px solid var(--border-color)' }}>
                <button 
                  className="btn btn-secondary text-sm" 
                  style={{ width: 'auto', padding: '0.4rem 1rem' }}
                  onClick={() => fetchJobs(false)}
                >
                  Show More History
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default App;
