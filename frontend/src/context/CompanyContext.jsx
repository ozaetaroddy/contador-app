import { createContext, useContext, useState, useEffect } from 'react';
import api from '../api/axios';

const CompanyContext = createContext();

export const CompanyProvider = ({ children }) => {
  const [activeCompany, setActiveCompanyState] = useState(null);

  // Persistir en localStorage
  useEffect(() => {
    const saved = localStorage.getItem('activeCompany');
    if (saved) {
      try { setActiveCompanyState(JSON.parse(saved)); } catch {}
    }
  }, []);

  const setActiveCompany = (c) => {
    setActiveCompanyState(c);
    if (c) localStorage.setItem('activeCompany', JSON.stringify(c));
    else localStorage.removeItem('activeCompany');
  };

  return (
    <CompanyContext.Provider value={{ activeCompany, setActiveCompany }}>
      {children}
    </CompanyContext.Provider>
  );
};

export const useCompany = () => useContext(CompanyContext);