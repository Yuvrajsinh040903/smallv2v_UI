import React, { useState, useEffect } from 'react';
import { Folder, File, ArrowLeft, X, FolderOpen, Check } from 'lucide-react';

const FileBrowser = ({ isOpen, onClose, onSelect, filterExt = [] }) => {
  const [currentPath, setCurrentPath] = useState('');
  const [folders, setFolders] = useState([]);
  const [files, setFiles] = useState([]);
  const [selectedFile, setSelectedFile] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (isOpen) {
      fetchFiles(currentPath);
    }
  }, [currentPath, isOpen]);

  const fetchFiles = async (path) => {
    setLoading(true);
    setError(null);
    try {
      const host = window.location.host.includes('localhost') || window.location.host.includes('5173') ? 'localhost:8000' : window.location.host;
      const res = await fetch(`http://${host}/api/files/browse?path=${encodeURIComponent(path)}`);
      if (!res.ok) {
        throw new Error(`Failed to read directory: ${res.statusText}`);
      }
      const data = await res.json();
      setFolders(data.folders);
      // Filter files by extension if filter is provided
      let fileList = data.files;
      if (filterExt.length > 0) {
        fileList = fileList.filter(f => {
          const ext = '.' + f.name.split('.').pop().toLowerCase();
          return filterExt.map(e => e.toLowerCase()).includes(ext);
        });
      }
      setFiles(fileList);
      setSelectedFile(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen) return null;

  const handleFolderClick = (folderPath) => {
    setCurrentPath(folderPath);
  };

  const handleBreadcrumbClick = (index) => {
    if (index === -1) {
      setCurrentPath('');
      return;
    }
    const parts = currentPath.split('/');
    const nextPath = parts.slice(0, index + 1).join('/');
    setCurrentPath(nextPath);
  };

  const formatSize = (bytes) => {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  };

  const parts = currentPath ? currentPath.split('/') : [];

  const handleSelectClick = () => {
    if (selectedFile) {
      onSelect(selectedFile);
      onClose();
    }
  };

  return (
    <div className="modal-overlay">
      <div className="modal-content">
        <div className="modal-header">
          <h3>Browse Server Files</h3>
          <button 
            className="btn btn-secondary" 
            style={{ width: 'auto', padding: '0.3rem' }} 
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>
        
        <div className="modal-body">
          <div className="breadcrumbs">
            <span className="breadcrumb-item" onClick={() => handleBreadcrumbClick(-1)}>root</span>
            {parts.map((p, idx) => (
              <React.Fragment key={idx}>
                <span className="breadcrumb-sep">/</span>
                <span className="breadcrumb-item" onClick={() => handleBreadcrumbClick(idx)}>{p}</span>
              </React.Fragment>
            ))}
          </div>

          {error && <div className="text-danger" style={{ marginBottom: '1rem' }}>{error}</div>}

          {loading ? (
            <div style={{ textAlign: 'center', padding: '2rem' }} className="text-muted">Loading files...</div>
          ) : (
            <div className="file-list">
              {currentPath && (
                <div 
                  className="file-row" 
                  onClick={() => {
                    const idx = parts.length - 2;
                    handleBreadcrumbClick(idx);
                  }}
                >
                  <ArrowLeft size={16} />
                  <span>.. (Parent Directory)</span>
                  <span></span>
                </div>
              )}

              {folders.map(f => (
                <div 
                  key={f.path} 
                  className="file-row" 
                  onDoubleClick={() => handleFolderClick(f.path)}
                  onClick={() => handleFolderClick(f.path)}
                >
                  <Folder size={16} className="text-warning" />
                  <span>{f.name}</span>
                  <span className="text-muted" style={{ fontSize: '0.8rem' }}>Folder</span>
                </div>
              ))}

              {files.map(f => (
                <div 
                  key={f.path} 
                  className={`file-row ${selectedFile?.path === f.path ? 'selected' : ''}`}
                  onClick={() => setSelectedFile(f)}
                >
                  <File size={16} className="text-muted" />
                  <span className="file-row-name">{f.name}</span>
                  <span className="file-row-size">{formatSize(f.size)}</span>
                </div>
              ))}

              {folders.length === 0 && files.length === 0 && (
                <div style={{ textAlign: 'center', padding: '2rem' }} className="text-muted">This directory is empty</div>
              )}
            </div>
          )}
        </div>

        <div className="modal-header" style={{ borderTop: '1px solid var(--border-color)', borderBottom: 'none', justifyContent: 'flex-end', gap: '0.75rem' }}>
          <button className="btn btn-secondary" style={{ width: 'auto' }} onClick={onClose}>
            Cancel
          </button>
          <button 
            className="btn btn-primary" 
            style={{ width: 'auto' }} 
            onClick={handleSelectClick}
            disabled={!selectedFile}
          >
            <Check size={16} style={{ marginRight: '0.25rem' }} /> Select File
          </button>
        </div>
      </div>
    </div>
  );
};

export default FileBrowser;
