// components/EmitirFactura.jsx
import { useState } from 'react';
import api from '../api/axios';

export default function EmitirFactura() {
  const [facturaData, setFacturaData] = useState({
    fechaEmision: new Date().toLocaleDateString('es-EC'), // Formato DD/MM/YYYY
    tipoIdentificacionComprador: '07', // Consumidor Final
    razonSocialComprador: 'CONSUMIDOR FINAL',
    identificacionComprador: '9999999999999',
    totalSinImpuestos: 100.00,
    totalConImpuestos: [{ codigo: '2', codigoPorcentaje: '4', baseImponible: 100.00, valor: 15.00 }],
    importeTotal: 115.00,
    pagos: [{ formaPago: '01', total: 115.00 }],
    detalles: [{
      codigoPrincipal: 'PROD001',
      descripcion: 'Servicio de prueba',
      cantidad: 1,
      precioUnitario: 100.00,
      descuento: 0,
      precioTotalSinImpuesto: 100.00,
      impuestos: [{ codigo: '2', codigoPorcentaje: '4', tarifa: 15, baseImponible: 100.00, valor: 15.00 }],
    }],
  });
  const [resultado, setResultado] = useState(null);

  const handleEmitir = async () => {
    try {
      const { data } = await api.post('/facturas/emitir', facturaData);
      setResultado(data);
      alert(`Factura ${data.estado}. Clave de Acceso: ${data.claveAcceso}`);
    } catch (error) {
      alert(error.response?.data?.message || 'Error al emitir la factura');
    }
  };

  return (
    <div className="p-4 bg-white rounded shadow">
      <h2 className="text-xl font-bold mb-4">Emitir Factura de Prueba</h2>
      {/* Aquí podrías mostrar un formulario para editar los datos */}
      <button onClick={handleEmitir} className="bg-green-600 text-white px-4 py-2 rounded">
        Emitir Factura
      </button>
      {resultado && (
        <div className="mt-4 p-2 bg-gray-100 rounded">
          <p><strong>Estado:</strong> {resultado.estado}</p>
          <p><strong>Clave de Acceso:</strong> {resultado.claveAcceso}</p>
        </div>
      )}
    </div>
  );
}