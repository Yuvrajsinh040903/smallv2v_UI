import React, { useEffect, useRef, useState } from 'react';
import { Terminal, Copy, Trash2 } from 'lucide-react';

const Console = ({ jobId, isRunning }) => {
  const [logs, setLogs] = useState('');
  const [connected, setConnected] = useState(false);
  const consoleBodyRef = useRef(null);
  const wsRef = useRef(null);

  useEffect(() => {
    if (!jobId) {
      setLogs('No active job selected. Select a job from history or start a new run.');
      return;
    }

    setLogs('Connecting to log stream...');
    setConnected(false);

    // Establish WebSocket connection
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const host = window.location.host.includes('localhost') || window.location.host.includes('5173') ? 'localhost:8000' : window.location.host;
    const wsUrl = `${protocol}//${host}/api/jobs/${jobId}/ws-logs`;

    const connectWs = () => {
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        setConnected(true);
        setLogs(''); // Clear connecting message once open
      };

      ws.onmessage = (event) => {
        setLogs((prev) => prev + event.data);
      };

      ws.onclose = () => {
        setConnected(false);
        // Retry connection once if the job is running
        if (isRunning) {
          setTimeout(connectWs, 2000);
        }
      };

      ws.onerror = () => {
        setConnected(false);
      };
    };

    connectWs();

    return () => {
      if (wsRef.current) {
        wsRef.current.close();
      }
    };
  }, [jobId, isRunning]);

  // Auto-scroll to bottom
  useEffect(() => {
    if (consoleBodyRef.current) {
      consoleBodyRef.current.scrollTop = consoleBodyRef.current.scrollHeight;
    }
  }, [logs]);

  const copyToClipboard = () => {
    navigator.clipboard.writeText(logs);
    alert('Logs copied to clipboard');
  };

  const clearLogs = () => {
    setLogs('');
  };

  return (
    <div className="console-wrapper">
      <div className="console-header">
        <div className="console-title">
          <Terminal size={16} />
          <span>Execution Console {jobId ? `(${jobId})` : ''}</span>
        </div>
        <div className="flex-row">
          <span 
            className={`console-status-dot ${connected ? 'active' : ''}`}
            title={connected ? 'Connected' : 'Disconnected'}
          />
          <button 
            className="btn btn-secondary" 
            style={{ padding: '0.25rem 0.5rem', fontSize: '0.8rem', width: 'auto' }} 
            onClick={copyToClipboard}
            title="Copy Logs"
            disabled={!logs}
          >
            <Copy size={12} />
          </button>
          <button 
            className="btn btn-secondary" 
            style={{ padding: '0.25rem 0.5rem', fontSize: '0.8rem', width: 'auto' }} 
            onClick={clearLogs}
            title="Clear Terminal"
            disabled={!logs}
          >
            <Trash2 size={12} />
          </button>
        </div>
      </div>
      <div className="console-body" ref={consoleBodyRef}>
        {logs.split('\n').map((line, idx) => {
          let className = "console-line";
          if (line.startsWith('Running:')) {
            className = "console-line-cmd";
          } else if (line.includes('[04]') || line.includes('[03]') || line.includes('[02]') || line.includes('[01]')) {
            className = "console-line-info";
          } else if (line.toLowerCase().includes('error') || line.toLowerCase().includes('fail')) {
            className = "console-line-error";
          }
          return (
            <div key={idx} className={className}>
              {line}
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default Console;
