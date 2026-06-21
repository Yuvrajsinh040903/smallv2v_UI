import React, { useState, useRef } from 'react';
import { Upload, Video, Play, Download, Settings, RefreshCw, FileText } from 'lucide-react';

const E2EFlow = ({ onJobCreated, activeJob, sysConfig }) => {
  const [videoFile, setVideoFile] = useState(null);
  const [dragActive, setDragActive] = useState(false);
  
  // Pipeline settings
  const [asrBackend, setAsrBackend] = useState('eleven');
  const [translateEngine, setTranslateEngine] = useState('ssmt');
  const [sourceLang, setSourceLang] = useState('eng');
  const [targetLang, setTargetLang] = useState('hin');
  const [ttsGender, setTtsGender] = useState('female');
  const [domainTerms, setDomainTerms] = useState('');
  const [runLatentsync, setRunLatentsync] = useState(false);
  const [combineThreshold, setCombineThreshold] = useState(4);
  
  const [loading, setLoading] = useState(false);
  const fileInputRef = useRef(null);

  const handleDrag = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === "dragenter" || e.type === "dragover") {
      setDragActive(true);
    } else if (e.type === "dragleave") {
      setDragActive(false);
    }
  };

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      const file = e.dataTransfer.files[0];
      if (file.type.includes("video/mp4") || file.name.endsWith(".mp4")) {
        setVideoFile(file);
      } else {
        alert("Only MP4 videos are supported.");
      }
    }
  };

  const handleFileChange = (e) => {
    if (e.target.files && e.target.files[0]) {
      setVideoFile(e.target.files[0]);
    }
  };

  const triggerFileInput = () => {
    fileInputRef.current.click();
  };

  const startPipeline = async () => {
    if (!videoFile) return;

    setLoading(true);
    const formData = new FormData();
    formData.append('video_file', videoFile);
    formData.append('asr_backend', asrBackend);
    formData.append('translate_engine', translateEngine);
    formData.append('source_lang', sourceLang);
    formData.append('target_lang', targetLang);
    formData.append('tts_gender', ttsGender);
    if (domainTerms) {
      formData.append('domain_terms', domainTerms);
    }
    formData.append('run_latentsync', runLatentsync);
    formData.append('combine_threshold', combineThreshold);

    try {
      const host = window.location.host.includes('localhost') || window.location.host.includes('5173') ? 'localhost:8000' : window.location.host;
      // 1. Create Job
      const res = await fetch(`http://${host}/api/jobs`, {
        method: 'POST',
        body: formData,
      });

      if (!res.ok) {
        throw new Error(`Failed to create job: ${res.statusText}`);
      }

      const job = await res.json();
      onJobCreated(job);

      // 2. Start running
      const runRes = await fetch(`http://${host}/api/jobs/${job.id}/run`, {
        method: 'POST',
      });

      if (!runRes.ok) {
        throw new Error(`Failed to start job: ${runRes.statusText}`);
      }
      
      // Update UI to show it's running
      job.status = 'running';
      onJobCreated(job);
    } catch (err) {
      alert(err.message);
    } finally {
      setLoading(false);
    }
  };

  // Build the deliverable video URLs
  const getOutputVideoUrl = () => {
    if (!activeJob || activeJob.status !== 'completed') return null;
    const step4 = activeJob.steps.step4;
    if (step4 && step4.outputs && step4.outputs.video_path) {
      // Convert absolute path to served artifact path
      const p = step4.outputs.video_path;
      const jobFolder = `job_${activeJob.id}`;
      // Extract from "work/job_xxx/stem/video.mp4" -> "/api/artifacts/job_xxx/stem/video.mp4"
      const parts = p.split(`/work/`);
      const relPath = parts[1] || `${jobFolder}/${Path(p).parent.name}/${Path(p).name}`;
      const host = window.location.host.includes('localhost') || window.location.host.includes('5173') ? 'localhost:8000' : window.location.host;
      return `http://${host}/api/artifacts/${relPath}`;
    }
    return null;
  };

  const getOutputVttUrl = () => {
    if (!activeJob || activeJob.status !== 'completed') return null;
    const step4 = activeJob.steps.step4;
    if (step4 && step4.outputs && step4.outputs.vtt_path) {
      const p = step4.outputs.vtt_path;
      const parts = p.split(`/work/`);
      const relPath = parts[1];
      const host = window.location.host.includes('localhost') || window.location.host.includes('5173') ? 'localhost:8000' : window.location.host;
      return `http://${host}/api/artifacts/${relPath}`;
    }
    return null;
  };

  const videoUrl = getOutputVideoUrl();
  const vttUrl = getOutputVttUrl();

  return (
    <div className="card">
      <h3 className="card-title">
        <Video size={20} className="text-primary" /> Direct Video Translation (E2E)
      </h3>

      {/* File Upload Zone */}
      {!videoFile ? (
        <div 
          className={`dropzone ${dragActive ? 'active' : ''}`}
          onDragEnter={handleDrag}
          onDragOver={handleDrag}
          onDragLeave={handleDrag}
          onDrop={handleDrop}
          onClick={triggerFileInput}
        >
          <input 
            type="file" 
            ref={fileInputRef} 
            onChange={handleFileChange} 
            accept="video/mp4" 
            style={{ display: 'none' }}
          />
          <div className="dropzone-icon">
            <Upload size={24} />
          </div>
          <div>
            <p style={{ fontWeight: 600, fontSize: '1.05rem' }}>Drag & Drop video file here</p>
            <p className="text-muted text-sm" style={{ marginTop: '0.25rem' }}>Supports MP4 formats up to several hundred MBs</p>
          </div>
          <button className="btn btn-secondary" style={{ width: 'auto', pointerEvents: 'none' }}>
            Choose File
          </button>
        </div>
      ) : (
        <div className="dropzone" style={{ borderStyle: 'solid', borderColor: 'rgba(255,255,255,0.08)' }}>
          <Video size={40} className="text-primary" />
          <div>
            <p style={{ fontWeight: 600 }}>{videoFile.name}</p>
            <p className="text-muted text-sm">{(videoFile.size / (1024 * 1024)).toFixed(2)} MB</p>
          </div>
          <div className="flex-row">
            <button className="btn btn-secondary" onClick={() => setVideoFile(null)} disabled={loading}>
              Remove File
            </button>
          </div>
        </div>
      )}

      {/* Settings Grid */}
      <div className="form-grid">
        <div className="form-group">
          <label className="form-label">ASR Backend</label>
          <select 
            className="input-select" 
            value={asrBackend} 
            onChange={(e) => setAsrBackend(e.target.value)}
            disabled={loading}
          >
            {sysConfig?.asr_backends?.map(b => (
              <option key={b} value={b}>{b === 'eleven' ? 'ElevenLabs Scribe' : 'IIITH oneASR'}</option>
            ))}
          </select>
        </div>

        <div className="form-group">
          <label className="form-label">Translate Engine</label>
          <select 
            className="input-select" 
            value={translateEngine} 
            onChange={(e) => setTranslateEngine(e.target.value)}
            disabled={loading}
          >
            {sysConfig?.engines?.map(e => (
              <option key={e} value={e}>{e.toUpperCase()}</option>
            ))}
          </select>
        </div>

        <div className="form-group">
          <label className="form-label">Source Language</label>
          <select 
            className="input-select" 
            value={sourceLang} 
            onChange={(e) => setSourceLang(e.target.value)}
            disabled={loading}
          >
            {sysConfig?.languages && Object.entries(sysConfig.languages).map(([code, name]) => (
              <option key={code} value={code}>{name} ({code})</option>
            ))}
          </select>
        </div>

        <div className="form-group">
          <label className="form-label">Target Language</label>
          <select 
            className="input-select" 
            value={targetLang} 
            onChange={(e) => setTargetLang(e.target.value)}
            disabled={loading}
          >
            {sysConfig?.languages && Object.entries(sysConfig.languages).map(([code, name]) => (
              <option key={code} value={code}>{name} ({code})</option>
            ))}
          </select>
        </div>

        <div className="form-group">
          <label className="form-label">TTS Voice Gender</label>
          <select 
            className="input-select" 
            value={ttsGender} 
            onChange={(e) => setTtsGender(e.target.value)}
            disabled={loading}
          >
            {sysConfig?.genders?.map(g => (
              <option key={g} value={g}>{g.charAt(0).toUpperCase() + g.slice(1)}</option>
            ))}
          </select>
        </div>

        <div className="form-group">
          <label className="form-label">Domain Terms (comma-separated)</label>
          <input 
            type="text" 
            className="input-text" 
            placeholder="e.g. phishing, OTP, KYC" 
            value={domainTerms}
            onChange={(e) => setDomainTerms(e.target.value)}
            disabled={loading}
          />
        </div>
      </div>

      {/* Advanced Settings Toggle */}
      <div className="switch-container">
        <div>
          <p style={{ fontWeight: 500 }}>Run LatentSync</p>
          <p className="text-muted text-sm">Applies a secondary deep lip-sync pass (requires GPU)</p>
        </div>
        <label className="switch">
          <input 
            type="checkbox" 
            checked={runLatentsync} 
            onChange={(e) => setRunLatentsync(e.target.checked)}
            disabled={loading}
          />
          <span className="slider"></span>
        </label>
      </div>

      <button 
        className="btn btn-primary" 
        onClick={startPipeline}
        disabled={!videoFile || loading || (activeJob && (activeJob.status === 'running' || activeJob.status === 'pending'))}
      >
        {loading || (activeJob && (activeJob.status === 'running' || activeJob.status === 'pending')) ? (
          <>
            <RefreshCw className="spin" size={18} />
            <span>Processing Video Translation...</span>
          </>
        ) : (
          <>
            <Play size={18} />
            <span>Translate Video</span>
          </>
        )}
      </button>

      {/* Final Video Output Preview */}
      {activeJob && activeJob.status === 'completed' && videoUrl && (
        <div className="preview-container" style={{ marginTop: '1rem', paddingTop: '1.5rem', borderTop: '1px solid var(--border-color)' }}>
          <h4 className="flex-row">
            <Play size={16} className="text-success" /> Translated Result Preview
          </h4>
          <video className="video-player" controls src={videoUrl}>
            Your browser does not support the video tag.
          </video>
          <div className="form-grid">
            <a href={videoUrl} download className="btn btn-secondary" target="_blank" rel="noreferrer">
              <Download size={16} /> Download Translated Video
            </a>
            {vttUrl && (
              <a href={vttUrl} download className="btn btn-secondary" target="_blank" rel="noreferrer">
                <FileText size={16} /> Download Subtitles (WebVTT)
              </a>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default E2EFlow;
