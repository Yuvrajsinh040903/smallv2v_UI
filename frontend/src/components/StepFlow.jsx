import React, { useState } from 'react';
import { Play, FileCode, CheckCircle, AlertTriangle, HelpCircle, HardDrive, Upload, Video, FileText, Download } from 'lucide-react';
import FileBrowser from './FileBrowser';

const StepFlow = ({ activeJob, onJobUpdated, sysConfig }) => {
  // Local state for step inputs
  const [inputs, setInputs] = useState({
    step1: { video_path: '' },
    step2: { vtt_path: '' },
    step3: { vtt_path: '' },
    step4: { video_path: '', vtt_path: '' },
  });

  // Local state for step configurations
  const [config, setConfig] = useState({
    asr_backend: 'eleven',
    translate_engine: 'ssmt',
    source_lang: 'eng',
    target_lang: 'hin',
    tts_gender: 'female',
    domain_terms: '',
    domain_term_prefix: '[ROMAN:',
    domain_term_suffix: ']',
    run_latentsync: false,
    combine_threshold: 4
  });

  // File browser state
  const [browserOpen, setBrowserOpen] = useState(false);
  const [activeBrowserTarget, setActiveBrowserTarget] = useState(null); // { stepId, key, filter }

  // Uploading state
  const [uploading, setUploading] = useState(false);

  const handleBrowseOpen = (stepId, key, filter) => {
    setActiveBrowserTarget({ stepId, key, filter });
    setBrowserOpen(true);
  };

  const handleFileSelect = (selectedFile) => {
    if (!activeBrowserTarget) return;
    const { stepId, key } = activeBrowserTarget;
    setInputs(prev => ({
      ...prev,
      [stepId]: {
        ...prev[stepId],
        [key]: selectedFile.absolute_path
      }
    }));
  };

  const handleLocalUpload = async (e, stepId, key) => {
    if (!e.target.files || !e.target.files[0]) return;
    const file = e.target.files[0];
    
    setUploading(true);
    const formData = new FormData();
    formData.append('file', file);

    try {
      const host = window.location.host.includes('localhost') || window.location.host.includes('5173') ? 'localhost:8000' : window.location.host;
      const res = await fetch(`http://${host}/api/files/upload`, {
        method: 'POST',
        body: formData,
      });

      if (!res.ok) {
        throw new Error('Upload failed');
      }

      const data = await res.json();
      setInputs(prev => ({
        ...prev,
        [stepId]: {
          ...prev[stepId],
          [key]: data.absolute_path
        }
      }));
    } catch (err) {
      alert(err.message);
    } finally {
      setUploading(false);
    }
  };

  const runStep = async (stepId) => {
    if (!activeJob) {
      alert('Please create or select a job first.');
      return;
    }

    const stepInputs = inputs[stepId];
    
    // Config validation
    try {
      const host = window.location.host.includes('localhost') || window.location.host.includes('5173') ? 'localhost:8000' : window.location.host;
      const res = await fetch(`http://${host}/api/jobs/${activeJob.id}/run-step`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          step_id: stepId,
          inputs: stepInputs,
          config: {
            ...config,
            tts_lang: config.target_lang
          }
        }),
      });

      if (!res.ok) {
        const errData = await res.json();
        throw new Error(errData.detail || 'Step execution failed');
      }

      // Update parent state
      const updatedJob = { ...activeJob };
      updatedJob.status = 'running';
      updatedJob.steps[stepId].status = 'running';
      onJobUpdated(updatedJob);
    } catch (err) {
      alert(err.message);
    }
  };

  const getStepStatusBadge = (status) => {
    switch (status) {
      case 'completed':
        return <span className="step-status-text completed"><CheckCircle size={14} style={{ verticalAlign: 'middle', marginRight: '0.2rem' }} /> Done</span>;
      case 'failed':
        return <span className="step-status-text failed"><AlertTriangle size={14} style={{ verticalAlign: 'middle', marginRight: '0.2rem' }} /> Failed</span>;
      case 'running':
        return <span className="step-status-text running">Running...</span>;
      default:
        return <span className="step-status-text pending">Pending</span>;
    }
  };

  // Helper to pipe outputs to next step inputs
  const autoPipeOutput = (sourceStepId, destStepId, destKey) => {
    const outputs = activeJob?.steps?.[sourceStepId]?.outputs;
    let outputPath = '';
    if (outputs) {
      if (destKey === 'video_path' && outputs.video_path) {
        outputPath = outputs.video_path;
      } else if (destKey === 'vtt_path' && outputs.vtt_path) {
        outputPath = outputs.vtt_path;
      }
    }
    if (outputPath) {
      setInputs(prev => ({
        ...prev,
        [destStepId]: {
          ...prev[destStepId],
          [destKey]: outputPath
        }
      }));
    } else {
      alert(`No output found for ${sourceStepId}. Run it first!`);
    }
  };

  const truncatePath = (path) => {
    if (!path) return '';
    const parts = path.split('/');
    if (parts.length <= 3) return path;
    return '.../' + parts.slice(-3).join('/');
  };

  // Define steps config
  const stepsList = [
    {
      id: 'step1',
      num: 1,
      title: 'Speech Recognition (ASR)',
      description: 'Extract audio from MP4 and transcribe it to WebVTT subtitles.',
      prereqs: [
        { key: 'video_path', label: 'Input Video (.mp4)', filter: ['.mp4'] }
      ],
      configUI: (
        <div className="form-group">
          <label className="form-label">ASR Backend</label>
          <select 
            className="input-select" 
            value={config.asr_backend}
            onChange={(e) => setConfig(prev => ({ ...prev, asr_backend: e.target.value }))}
          >
            {sysConfig?.asr_backends?.map(b => (
              <option key={b} value={b}>{b === 'eleven' ? 'ElevenLabs Scribe' : 'IIITH oneASR'}</option>
            ))}
          </select>
        </div>
      )
    },
    {
      id: 'step2',
      num: 2,
      title: 'Caption LLM Preprocessing',
      description: 'Format, add punctuation, remove disfluencies, and tag domain terms.',
      prereqs: [
        { key: 'vtt_path', label: 'Transcription Subtitle (.vtt)', filter: ['.vtt', '.srt'], pipeFrom: 'step1' }
      ],
      configUI: (
        <div className="form-group">
          <label className="form-label">Domain Terms (comma-separated)</label>
          <input 
            type="text" 
            className="input-text" 
            placeholder="e.g. phishing, OTP, KYC" 
            value={config.domain_terms}
            onChange={(e) => setConfig(prev => ({ ...prev, domain_terms: e.target.value }))}
          />
        </div>
      )
    },
    {
      id: 'step3',
      num: 3,
      title: 'Machine Translation',
      description: 'Translate WebVTT segment-by-segment into the target language.',
      prereqs: [
        { key: 'vtt_path', label: 'Preprocessed Subtitle (.vtt)', filter: ['.vtt'], pipeFrom: 'step2' }
      ],
      configUI: (
        <div className="form-grid" style={{ gap: '0.75rem' }}>
          <div className="form-group">
            <label className="form-label">Translation Engine</label>
            <select 
              className="input-select" 
              value={config.translate_engine}
              onChange={(e) => setConfig(prev => ({ ...prev, translate_engine: e.target.value }))}
            >
              {sysConfig?.engines?.map(e => (
                <option key={e} value={e}>{e.toUpperCase()}</option>
              ))}
            </select>
          </div>
          <div className="form-group">
            <label className="form-label">Target Language</label>
            <select 
              className="input-select" 
              value={config.target_lang}
              onChange={(e) => setConfig(prev => ({ ...prev, target_lang: e.target.value }))}
            >
              {sysConfig?.languages && Object.entries(sysConfig.languages).map(([code, name]) => (
                <option key={code} value={code}>{name} ({code})</option>
              ))}
            </select>
          </div>
        </div>
      )
    },
    {
      id: 'step4',
      num: 4,
      title: 'TTS + MoviePy Lip-sync Synthesis',
      description: 'Generate synthetic voice from translated subtitle cues and apply MoviePy lipsync.',
      prereqs: [
        { key: 'video_path', label: 'Original Video (.mp4)', filter: ['.mp4'] },
        { key: 'vtt_path', label: 'Translated Subtitle (.vtt)', filter: ['.vtt'], pipeFrom: 'step3' }
      ],
      configUI: (
        <div className="form-grid" style={{ gap: '0.75rem' }}>
          <div className="form-group">
            <label className="form-label">TTS Voice Gender</label>
            <select 
              className="input-select" 
              value={config.tts_gender}
              onChange={(e) => setConfig(prev => ({ ...prev, tts_gender: e.target.value }))}
            >
              <option value="female">Female</option>
              <option value="male">Male</option>
            </select>
          </div>
          <div className="form-group" style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: '0.5rem 0' }}>
            <div>
              <p style={{ fontSize: '0.875rem', fontWeight: 500 }}>Run LatentSync</p>
              <p className="text-muted text-sm">GPU pass</p>
            </div>
            <label className="switch">
              <input 
                type="checkbox" 
                checked={config.run_latentsync}
                onChange={(e) => setConfig(prev => ({ ...prev, run_latentsync: e.target.checked }))}
              />
              <span className="slider"></span>
            </label>
          </div>
        </div>
      )
    }
  ];

  return (
    <div className="card">
      <h3 className="card-title">
        <Play size={20} className="text-primary" /> Step-by-Step Execution
      </h3>

      <div className="timeline">
        {stepsList.map(step => {
          const stepDetail = activeJob?.steps?.[step.id] || {};
          const isCurrentActive = activeJob?.status === 'running' && activeJob?.current_step === step.id;
          
          // Verify if inputs for this step are satisfied
          const allSatisfied = step.prereqs.every(req => !!inputs[step.id][req.key]);

          return (
            <div 
              key={step.id} 
              className={`step-card ${isCurrentActive ? 'active' : ''} ${stepDetail.status === 'completed' ? 'completed' : ''}`}
            >
              <div className="step-badge">
                {step.num}
              </div>
              
              <div className="step-content">
                <div className="step-header">
                  <span className="step-title">{step.title}</span>
                  {getStepStatusBadge(stepDetail.status)}
                </div>
                
                <p className="text-muted text-sm" style={{ marginTop: '-0.25rem' }}>{step.description}</p>
                
                {/* Input Fields */}
                <div className="step-prereqs">
                  {step.prereqs.map(req => {
                    const currentVal = inputs[step.id][req.key];
                    return (
                      <div key={req.key} className="prereq-item">
                        <span className="prereq-name">
                          {req.key === 'video_path' ? <Video size={13} /> : <FileText size={13} />}
                          {req.label}
                        </span>
                        
                        <div className="prereq-file-select">
                          {currentVal ? (
                            <span className="prereq-file-name" title={currentVal}>
                              {truncatePath(currentVal)}
                            </span>
                          ) : (
                            <span className="text-danger text-sm" style={{ fontWeight: 500 }}>Missing</span>
                          )}

                          {/* Pipe from previous step helper */}
                          {req.pipeFrom && activeJob?.steps?.[req.pipeFrom]?.status === 'completed' && (
                            <button 
                              className="btn btn-secondary text-sm" 
                              style={{ width: 'auto', padding: '0.2rem 0.4rem', fontSize: '0.75rem' }}
                              onClick={() => autoPipeOutput(req.pipeFrom, step.id, req.key)}
                              title="Use output from previous step"
                            >
                              Auto-Pipe
                            </button>
                          )}

                          {/* Browse Server */}
                          <button 
                            className="btn btn-secondary text-sm" 
                            style={{ width: 'auto', padding: '0.2rem 0.4rem', fontSize: '0.75rem' }}
                            onClick={() => handleBrowseOpen(step.id, req.key, req.filter)}
                          >
                            <HardDrive size={11} style={{ marginRight: '0.1rem' }} /> Server
                          </button>

                          {/* Upload File */}
                          <label className="btn btn-secondary text-sm" style={{ width: 'auto', padding: '0.2rem 0.4rem', fontSize: '0.75rem', cursor: 'pointer', display: 'flex', gap: '0.1rem' }}>
                            <Upload size={11} /> Upload
                            <input 
                              type="file" 
                              accept={req.filter.join(',')} 
                              style={{ display: 'none' }}
                              onChange={(e) => handleLocalUpload(e, step.id, req.key)}
                            />
                          </label>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Configuration UI (for parameters) */}
                <div style={{ marginTop: '0.25rem' }}>
                  {step.configUI}
                </div>

                {/* Step Action Button */}
                <button 
                  className="btn btn-secondary" 
                  style={{ alignSelf: 'flex-start', width: 'auto', fontSize: '0.9rem', padding: '0.5rem 1rem' }}
                  disabled={!allSatisfied || (activeJob && (activeJob.status === 'running' || activeJob.status === 'pending')) || uploading}
                  onClick={() => runStep(step.id)}
                >
                  <Play size={14} style={{ marginRight: '0.25rem' }} /> Run Step {step.num}
                </button>

                {/* Outputs Download / Viewing */}
                {stepDetail.status === 'completed' && stepDetail.outputs && (
                  <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.5rem' }}>
                    {Object.entries(stepDetail.outputs).map(([key, val]) => {
                      const parts = val.split('/work/');
                      const relPath = parts[1];
                      const host = window.location.host.includes('localhost') || window.location.host.includes('5173') ? 'localhost:8000' : window.location.host;
                      const downloadUrl = `http://${host}/api/artifacts/${relPath}`;
                      
                      return (
                        <a 
                          key={key} 
                          href={downloadUrl} 
                          download 
                          className="artifact-link" 
                          style={{ textDecoration: 'none', color: '#fff', padding: '0.4rem 0.75rem', fontSize: '0.8rem' }}
                          target="_blank" 
                          rel="noreferrer"
                        >
                          <Download size={12} style={{ marginRight: '0.25rem' }} /> Download Output ({key.replace('_path', '').toUpperCase()})
                        </a>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <FileBrowser 
        isOpen={browserOpen}
        onClose={() => setBrowserOpen(false)}
        onSelect={handleFileSelect}
        filterExt={activeBrowserTarget?.filter || []}
      />
    </div>
  );
};

export default StepFlow;
