export default {
  content: ['./src/**/*.html'],
  theme: {
    extend: {
      colors: {
        neutral: {
          10: '#FFFFFF',
          20: '#E9E9E9',
          30: '#5A5A5A',
          40: '#414141',
          50: '#121212',
        },
        purple: {
          10: '#FCF0FF',
          20: '#EFB3FF',
          30: '#E168FF',
          40: '#5A2966',
          50: '#2D1533',
        },
        orange: {
          10: '#FFF7EE',
          20: '#FFD6A6',
          30: '#FF8B28',
          40: '#66461F',
          50: '#332310',
        },
        yellow: {
          10: '#FFFDEA',
          20: '#FCF291',
          30: '#FBE525',
          40: '#7a7012',
          50: '#47410A',
        },
        green: {
          10: '#EEFFF1',
          20: '#A6FFB4',
          30: '#2A9D8E',
          40: '#1F662A',
          50: '#103315',
        },
        blue: {
          10: '#EEFEFF',
          20: '#A6F9FF',
          30: '#4EF4FF',
          40: '#1F6266',
          50: '#103133',
        },
      },
      backgroundImage: {
        'grad-poy': 'linear-gradient(135deg, #EFB3FF 0%, #FFD6A6 50%, #FCF291 100%)',
        'grad-oyb': 'linear-gradient(135deg, #FFD6A6 0%, #FCF291 50%, #A6F9FF 100%)',
        'grad-oyb-lin': 'linear-gradient(90deg, #FFD6A6 0%, #FCF291 50%, #A6F9FF 100%)',
        'grad-poy-page': 'linear-gradient(0deg, #EFB3FF 0%, #FFD6A6 50%, #FCF291 100%)',
      },
      fontFamily: {
        urbanist: ['Urbanist', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
      fontSize: {
        'heading-l': ['3rem', { lineHeight: '3.5rem', fontWeight: '700' }],
        'heading-m': ['2.5rem', { lineHeight: '3rem', fontWeight: '700' }],
        'heading-s': ['2rem', { lineHeight: '2.5rem', fontWeight: '700' }],
        'xl-medium': ['1.5rem', { lineHeight: '2rem', fontWeight: '700' }],
        'xl-regular': ['1.5rem', { lineHeight: '2rem', fontWeight: '400' }],
        'l-medium': ['1.25rem', { lineHeight: '1.75rem', fontWeight: '700' }],
        'l-regular': ['1.25rem', { lineHeight: '1.75rem', fontWeight: '400' }],
        'm-medium': ['1rem', { lineHeight: '1.25rem', fontWeight: '700' }],
        'm-regular': ['1rem', { lineHeight: '1.25rem', fontWeight: '400' }],
        's-medium': ['0.875rem', { lineHeight: '1rem', fontWeight: '700' }],
        's-regular': ['0.875rem', { lineHeight: '1rem', fontWeight: '400' }],
        'xs-medium': ['0.75rem', { lineHeight: '0.875rem', fontWeight: '700' }],
        'xs-regular': ['0.75rem', { lineHeight: '0.875rem', fontWeight: '400' }],
      },
      screens: {
        tablet: '768px',
        desktop: '1440px',
      },
    },
  },
};
