import React from 'react';

interface TextAreaProps {
  id: string;
  value: string;
  onChange?: (value: string) => void;
  placeholder: string;
  readOnly?: boolean;
  isLoading?: boolean;
  children?: React.ReactNode;
}

const TextArea: React.FC<TextAreaProps> = ({ id, value, onChange, placeholder, readOnly = false, isLoading = false, children }) => {
  return (
    <div className="relative w-full h-full">
      <textarea
        id={id}
        value={value}
        onChange={(e) => onChange?.(e.target.value)}
        placeholder={placeholder}
        readOnly={readOnly}
        className="w-full h-full p-4 pr-14 text-slate-800 bg-white border border-slate-300 rounded-lg resize-none focus:outline-none focus:ring-2 focus:ring-indigo-500 transition duration-200 disabled:bg-slate-50"
        disabled={readOnly || isLoading}
      />
       {isLoading && (
         <div className="absolute inset-0 flex items-center justify-center bg-white bg-opacity-75 rounded-lg">
           <div className="w-8 h-8 border-4 border-indigo-500 border-solid rounded-full border-t-transparent animate-spin"></div>
         </div>
       )}
       <div className="absolute bottom-2 right-2">
         {children}
       </div>
    </div>
  );
};

export default TextArea;